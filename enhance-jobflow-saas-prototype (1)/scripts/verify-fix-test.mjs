import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs';
import dotenv from 'dotenv';

const APP = process.env.TEST_BASE_URL || 'http://127.0.0.1:3100';
const MOCK = process.env.MOCK_BASE_URL || 'http://127.0.0.1:8899';
if (fs.existsSync('.env')) dotenv.config({ path: '.env', override: false, quiet: true });
if (fs.existsSync('.env.local')) dotenv.config({ path: '.env.local', override: false, quiet: true });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const step = m => console.log(`✓ ${m}`);
const runId = Date.now().toString(36);

const mockMessages = async () => (await (await fetch(`${MOCK}/__messages`)).json()).messages;
async function latestCode(email) {
  const found = (await mockMessages())
    .filter(m => m.to?.[0]?.email === email && m.subject?.includes('kod weryfikacyjny'))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  assert.ok(found.length, `no verification email captured for ${email}`);
  const match = found[0].textContent.match(/kod weryfikacyjny:\s*(\d{6})/i);
  assert.ok(match, 'captured email has no code');
  return match[1]; // test memory only, never printed
}
async function fillCode(page, code) {
  for (let i = 0; i < 6; i++) await page.locator('.code-input-row input').nth(i).fill(code[i]);
  await page.getByRole('button', { name: 'Zweryfikuj kod', exact: true }).click();
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
let page = await context.newPage();
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));

try {
  // ---- 1+2+3. register -> real code -> submit -> onboarding -> dashboard --------
  const email = `fix-verify-${runId}@example.com`;
  const password = `FixVerify${runId}!`;
  await page.goto(`${APP}/register`);
  await page.getByRole('heading', { name: 'Utwórz konto' }).waitFor();
  await page.locator('.code-input-row input, .auth-form input').first().waitFor();
  await page.getByLabel('Imię', { exact: true }).fill('Fix');
  await page.getByLabel('Nazwa firmy', { exact: true }).fill('Fix Co');
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Hasło', { exact: true }).fill(password);
  await page.getByLabel('Powtórz hasło', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Utwórz konto', exact: true }).click();
  await page.waitForURL(/\/verify-email/);
  const code = await latestCode(email);
  await fillCode(page, code);
  await page.getByRole('heading', { name: 'Jak masz na imię?' }).waitFor({ timeout: 15000 });
  step('TEST 1-3: correct code accepted, session created, onboarding reached (no reset).');

  // ---- 6. refresh keeps the session --------------------------------------------
  await page.getByRole('button', { name: 'Dalej', exact: true }).click();
  await page.getByRole('button', { name: 'Dalej', exact: true }).click();
  await page.getByRole('button', { name: 'Hydraulika', exact: true }).click();
  await page.getByRole('button', { name: 'Dalej', exact: true }).click();
  await page.getByRole('button', { name: '6–10', exact: true }).click();
  await page.getByRole('button', { name: 'Dalej', exact: true }).click();
  await page.getByRole('button', { name: 'Kontakt z klientami', exact: true }).click();
  await page.getByRole('button', { name: 'Przygotuj mój workspace', exact: true }).click();
  await page.getByRole('heading', { name: 'Twój workspace jest gotowy.' }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Przejdź do dashboardu', exact: true }).click();
  try {
    await page.getByRole('heading', { name: /Dzień dobry/ }).waitFor({ timeout: 20000 });
  } catch {
    console.log('DIAG url:', page.url());
    console.log('DIAG h1s:', JSON.stringify(await page.locator('h1').allTextContents()));
    console.log('DIAG body:', (await page.locator('body').innerText()).slice(0, 500));
    await page.screenshot({ path: '/tmp/verify-fix-fail.png' });
    throw new Error('dashboard heading not visible after onboarding');
  }
  // Wait for the debounced workspace save to reach the server before reloading,
  // otherwise the reload can cancel the in-flight PUT and onboarding looks lost.
  await page.getByText('Wszystkie zmiany zapisane').waitFor({ timeout: 20000 });
  await page.reload();
  await page.getByRole('heading', { name: /Dzień dobry/ }).waitFor({ timeout: 15000 });
  assert.ok(!/\/login/.test(page.url()), 'after reload the user must stay authenticated');
  const dbUser = await pool.query('SELECT email_verified AS v FROM jobflow_users WHERE email=$1', [email]);
  assert.equal(dbUser.rows[0]?.v, true, 'account must be verified in the database');
  step('TEST 4-6: account verified in DB, dashboard reached, refresh keeps session.');

  // ---- 7. wrong code: error, form stays -----------------------------------------
  // Use a fresh logged-out context: an authenticated user is bounced off /register.
  const context2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page2 = await context2.newPage();
  page2.on('pageerror', e => pageErrors.push(`page2: ${e.message}`));
  const email2 = `fix-wrong-${runId}@example.com`;
  page = page2;
  await page.goto(`${APP}/register`);
  await page.getByRole('heading', { name: 'Utwórz konto' }).waitFor();
  await page.getByLabel('Imię', { exact: true }).fill('Fix2');
  await page.getByLabel('Nazwa firmy', { exact: true }).fill('Fix Co');
  await page.getByLabel('E-mail', { exact: true }).fill(email2);
  await page.getByLabel('Hasło', { exact: true }).fill(password);
  await page.getByLabel('Powtórz hasło', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Utwórz konto', exact: true }).click();
  await page.waitForURL(/\/verify-email/);
  await latestCode(email2);
  await fillCode(page, '000000');
  await page.getByText('Invalid verification code.', { exact: true }).waitFor();
  assert.ok(/\/verify-email/.test(page.url()), 'wrong code must keep the user on the verify screen');
  assert.equal(await page.locator('.code-input-row input').first().inputValue(), '0', 'digits must not be cleared on error');
  step('TEST 7: wrong code shows a clear error, form is not reset.');

  // ---- 8. expired code ------------------------------------------------------------
  await pool.query("UPDATE jobflow_verification_codes SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT id FROM jobflow_users WHERE email=$1) AND used_at IS NULL", [email2]);
  await fillCode(page, await latestCode(email2));
  await page.getByText('This verification code has expired. Please request a new code.', { exact: true }).waitFor();
  assert.ok(/\/verify-email/.test(page.url()), 'expired code must keep the user on the verify screen');
  step('TEST 8: expired code shows a clear expiry error, no reset.');

  // ---- 9. unverified recovery via resend ------------------------------------------
  await page.getByRole('button', { name: /Nie dostałeś kodu/ }).click();
  await page.getByText('Nowy kod został wysłany', { exact: false }).waitFor();
  const fresh = await latestCode(email2);
  await fillCode(page, fresh);
  await page.getByRole('heading', { name: 'Jak masz na imię?' }).waitFor({ timeout: 15000 });
  step('TEST 9: resend delivers a new code and the recovered account verifies.');

  // ---- already-verified submit redirects to login ----------------------------------
  // Logged-out context: an authenticated session would bounce off /verify-email.
  const context3 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page3 = await context3.newPage();
  page3.on('pageerror', e => pageErrors.push(`page3: ${e.message}`));
  await page3.goto(`${APP}/verify-email?email=${encodeURIComponent(email)}`);
  await page3.getByRole('heading', { name: 'Zweryfikuj swój e-mail' }).waitFor();
  await fillCode(page3, '123456');
  await page3.waitForURL(/\/login/, { timeout: 15000 });
  await page3.getByRole('heading', { name: 'Witaj ponownie' }).waitFor({ timeout: 15000 });
  await page3.waitForFunction(() => document.querySelector('input[name="email"]')?.value !== '', { timeout: 15000 });
  const loginEmail = await page3.getByLabel('E-mail', { exact: true }).inputValue();
  assert.equal(loginEmail, email, 'login email should be prefilled');
  step('TEST 10: submitting for a verified account redirects to login with email prefilled.');
  await context3.close();

  assert.equal(pageErrors.length, 0, pageErrors.join('\n'));
  console.log('\nAll verification-fix tests passed.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(error);
  process.exitCode = 1;
} finally { try { await context2.close(); } catch {} await browser.close(); await pool.end(); }
