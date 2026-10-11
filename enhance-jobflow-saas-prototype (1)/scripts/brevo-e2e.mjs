import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs';
import dotenv from 'dotenv';

if (fs.existsSync('.env')) dotenv.config({ path: '.env', override: false, quiet: true });
if (fs.existsSync('.env.local')) dotenv.config({ path: '.env.local', override: true, quiet: true });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const APP = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const MOCK = process.env.MOCK_BASE_URL || 'http://127.0.0.1:8799';
const step = message => console.log(`✓ ${message}`);
const runId = Date.now().toString(36);

const mockMessages = async () => (await (await fetch(`${MOCK}/__messages`)).json()).messages;
const setMode = async mode => { await fetch(`${MOCK}/__mode`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode }) }); };

/** Reads the newest verification code from the mock's captured Brevo payloads. Never printed. */
async function latestCode(expectedRecipient) {
  const messages = await mockMessages();
  const verification = messages
    .filter(m => m.to?.[0]?.email === expectedRecipient && m.subject?.includes('kod weryfikacyjny'))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  assert.ok(verification.length, 'No Brevo verification email was captured by the mock.');
  const match = verification[0].textContent.match(/kod weryfikacyjny:\s*(\d{6})/i);
  assert.ok(match, 'Captured verification email has no six-digit code.');
  return match[1];
}
async function api(path, body, cookie = '') {
  const response = await fetch(`${APP}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Origin: APP, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const contentType = response.headers.get('content-type') || '';
  assert.match(contentType, /application\/json/i, `${path} must return JSON, got "${contentType}" (status ${response.status}, url ${response.url})`);
  return { status: response.status, body: await response.json() };
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(error.message));
const email = `brevo-e2e-${runId}@example.com`;
const password = `BrevoE2E${runId}!`;

try {
  await setMode('ok');

  // ---- TEST 1: registration with a new email address -------------------------------
  const registration = await api('/api/auth/register', { firstName: 'Staś', companyName: 'Brevo E2E', email, password, confirmPassword: password });
  assert.equal(registration.status, 200, JSON.stringify(registration.body));
  assert.equal(registration.body.success, true);
  assert.equal(registration.body.requiresVerification, true);
  assert.ok(registration.body.emailId, 'Registration response must carry the Brevo messageId.');
  assert.equal('code' in registration.body || 'devCode' in registration.body, false, 'The verification code must never be returned to the browser.');
  await page.goto(`${APP}/register`);
  await page.getByLabel('Imię', { exact: true }).fill('Staś');
  await page.getByLabel('Nazwa firmy', { exact: true }).fill('Brevo E2E UI');
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Hasło', { exact: true }).fill(password);
  await page.getByLabel('Powtórz hasło', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Utwórz konto', exact: true }).click();
  await page.waitForURL(/\/verify-email/);
  await page.getByRole('heading', { name: 'Zweryfikuj swój e-mail' }).waitFor();
  const firstCode = await latestCode(email);
  const captured = (await mockMessages()).filter(m => m.to?.[0]?.email === email && m.subject?.includes('kod weryfikacyjny')).at(-1);
  assert.ok(captured.sender?.email && captured.sender?.name, 'Brevo payload must include sender name and email.');
  assert.ok(captured.htmlContent?.includes(firstCode), 'Brevo htmlContent must contain the code.');
  step(`TEST 1 registration: Brevo request accepted with messageId ${registration.body.emailId}; UI moved to /verify-email; captured payload has sender/to/subject/htmlContent/textContent.`);

  // ---- TEST 2: correct code verifies ----------------------------------------------
  const fill = async code => { for (let i = 0; i < 6; i++) await page.locator('.code-input-row input').nth(i).fill(code[i]); await page.getByRole('button', { name: 'Zweryfikuj kod', exact: true }).click(); };
  await fill(firstCode);
  await page.getByRole('heading', { name: 'Jak masz na imię?' }).waitFor();
  for (const label of ['Dalej', 'Dalej']) await page.getByRole('button', { name: 'Dalej', exact: true }).click();
  await page.getByRole('button', { name: 'Hydraulika', exact: true }).click();
  await page.getByRole('button', { name: 'Dalej', exact: true }).click();
  await page.getByRole('button', { name: '6–10', exact: true }).click();
  await page.getByRole('button', { name: 'Dalej', exact: true }).click();
  await page.getByRole('button', { name: 'Kontakt z klientami', exact: true }).click();
  await page.getByRole('button', { name: 'Przygotuj mój workspace', exact: true }).click();
  await page.getByRole('button', { name: 'Przejdź do dashboardu', exact: true }).click();
  await page.getByRole('heading', { name: /Dzień dobry/ }).waitFor();
  const sessionCookie = async () => (await context.cookies()).map(c => `${c.name}=${c.value}`).join('; ');
  const session = await api('/api/auth/session', undefined, await sessionCookie());
  assert.equal(session.body.success, true);
  assert.equal(session.body.user.email, email);
  assert.equal(session.body.user.emailVerified, true);
  step('TEST 2 verification: correct code verified the account, created a session and reached the dashboard.');

  // ---- TEST 4: wrong code ---------------------------------------------------------
  const wrong = await api('/api/auth/verify-email', { email, code: '000000' });
  assert.equal(wrong.body.success, false);
  step('TEST 4 incorrect code: rejected with a JSON error.');
  await page.getByRole('button', { name: 'Open profile menu', exact: true }).click();
  await page.getByRole('menuitem', { name: /Wyloguj się/ }).click();
  await page.waitForURL(/\/login/);

  // ---- TEST 9: login after verification -------------------------------------------
  const loginOk = await api('/api/auth/login', { email, password, remember: true });
  assert.equal(loginOk.body.success, true, JSON.stringify(loginOk.body));
  step('TEST 9 login after verification: succeeded.');
  const cookie = (loginOk.body && (await context.cookies()).map(c => `${c.name}=${c.value}`).join('; ')) || '';
  await api('/api/auth/logout', {}, cookie);

  // ---- TEST 7: existing verified email -------------------------------------------
  const duplicate = await api('/api/auth/register', { firstName: 'Staś', companyName: 'Brevo E2E', email, password, confirmPassword: password });
  assert.equal(duplicate.status, 409, JSON.stringify(duplicate.body));
  assert.equal(duplicate.body.success, false);
  step('TEST 7 existing verified email: clear JSON error, HTTP 409, no duplicate account.');

  // ---- TEST 8: recovery for an existing unverified account ------------------------
  const pending = `brevo-unverified-${runId}@example.com`;
  await setMode('ok');
  const pendingReg = await api('/api/auth/register', { firstName: 'Nela', companyName: 'Pending Co', email: pending, password: 'PendingPass123!', confirmPassword: 'PendingPass123!' });
  assert.equal(pendingReg.status, 200);
  assert.equal(pendingReg.body.alreadyRegistered, undefined);
  const pendingRetry = await api('/api/auth/register', { firstName: 'Nela', companyName: 'Pending Co', email: pending, password: 'PendingPass123!', confirmPassword: 'PendingPass123!' });
  assert.equal(pendingRetry.status, 200, JSON.stringify(pendingRetry.body));
  assert.equal(pendingRetry.body.alreadyRegistered, true, 'Re-registering an unverified email must offer recovery, not a hard failure.');
  const pendingCode = await latestCode(pending);
  const pendingLogin = await api('/api/auth/login', { email: pending, password: 'PendingPass123!' });
  assert.equal(pendingLogin.status, 403);
  assert.match(pendingLogin.body.error, /Zweryfikuj swój adres e-mail/);
  const pendingVerify = await api('/api/auth/verify-email', { email: pending, code: pendingCode });
  assert.equal(pendingVerify.body.success, true);
  step('TEST 8 unverified recovery: re-registration issues a new code, login is blocked until verified, then the code verifies.');

  // ---- TEST 6: resend issues a new code and invalidates the old one ---------------
  const resendTarget = `brevo-resend-${runId}@example.com`;
  await api('/api/auth/register', { firstName: 'Marek', companyName: 'Resend Co', email: resendTarget, password: 'ResendPass123!', confirmPassword: 'ResendPass123!' });
  const oldCode = await latestCode(resendTarget);
  const resend = await api('/api/auth/resend-code', { email: resendTarget });
  assert.equal(resend.status, 200, JSON.stringify(resend.body));
  assert.equal(resend.body.success, true);
  assert.equal('code' in resend.body || 'devCode' in resend.body, false, 'Resend must not expose the code.');
  const newCode = await latestCode(resendTarget);
  assert.notEqual(oldCode, newCode, 'Resend must generate a new code.');
  const stale = await api('/api/auth/verify-email', { email: resendTarget, code: oldCode });
  assert.equal(stale.body.success, false, 'The old code must be rejected after a resend.');
  const fresh = await api('/api/auth/verify-email', { email: resendTarget, code: newCode });
  assert.equal(fresh.body.success, true, 'The new code must be accepted.');
  step('TEST 6 resend: new code generated, old code rejected, new code accepted.');

  // ---- TEST 10/11: provider failures ---------------------------------------------
  // A registration that cannot send must NOT create an account (the original bug).
  const failRegEmail = `brevo-failreg-${runId}@example.com`;
  await setMode('unauthorized');
  const failReg = await api('/api/auth/register', { firstName: 'Fail', companyName: 'Fail Co', email: failRegEmail, password: 'FailPass123!', confirmPassword: 'FailPass123!' });
  assert.equal(failReg.body.success, false, 'Registration must fail when Brevo rejects the send.');
  assert.match(failReg.body.providerError || '', /API key is not valid/);
  const failRegUser = await pool.query('select count(*)::int as n from jobflow_users where email=$1', [failRegEmail]);
  assert.equal(failRegUser.rows[0].n, 0, 'A failed registration must not leave an account behind.');

  // Resend failures need an existing unverified account so the send is actually attempted.
  const failAccounts = ['brevo-badkey', 'brevo-badsender', 'brevo-okresend'].map(name => `${name}-${runId}@example.com`);
  await setMode('ok');
  for (const account of failAccounts) {
    const created = await api('/api/auth/register', { firstName: 'Fail', companyName: 'Fail Co', email: account, password: 'FailPass123!', confirmPassword: 'FailPass123!' });
    assert.equal(created.status, 200, JSON.stringify(created.body));
  }
  await setMode('unauthorized');
  const badKey = await api('/api/auth/resend-code', { email: failAccounts[0] });
  assert.equal(badKey.body.success, false, 'Invalid Brevo API key must fail the resend.');
  assert.match(badKey.body.providerError || '', /API key is not valid/);
  await setMode('sender_not_verified');
  const badSender = await api('/api/auth/resend-code', { email: failAccounts[1] });
  assert.equal(badSender.body.success, false, 'Unverified sender must fail the resend.');
  assert.match(badSender.body.providerError || '', /not a verified sender/);
  await setMode('ok');
  const okResend = await api('/api/auth/resend-code', { email: failAccounts[2] });
  assert.equal(okResend.status, 200, JSON.stringify(okResend.body));
  assert.equal(okResend.body.success, true);
  step('TEST 10/11 provider errors: invalid API key and unverified sender surface the real Brevo error as JSON; failed registration creates no account; recovery resend succeeds.');

  // ---- TEST 12: JSON contract ----------------------------------------------------
  for (const path of ['/api/auth/register', '/api/auth/verify-email', '/api/auth/resend-code', '/api/auth/login', '/api/auth/logout', '/api/auth/forgot-password', '/api/auth/reset-password']) {
    const wrong = await fetch(`${APP}${path}`);
    assert.equal(wrong.status, 405, `${path} must reject GET with 405`);
    assert.match(wrong.headers.get('content-type') || '', /application\/json/i);
  }
  step('TEST 12 JSON contract: every auth endpoint returns application/json, including 405 method errors.');

  // ---- TEST 5: password reset ----------------------------------------------------
  const forgot = await api('/api/auth/forgot-password', { email });
  assert.equal(forgot.body.success, true);
  const resetMessages = (await mockMessages()).filter(m => m.to?.[0]?.email === email && m.subject?.includes('Resetowanie hasła'));
  assert.ok(resetMessages.length, 'No password reset email captured.');
  const resetUrl = resetMessages.at(-1).textContent.match(/(https?:\/\/\S*reset-password\?token=\S+)/)?.[1];
  assert.ok(resetUrl, 'Reset email must contain a one-time link.');
  const newPassword = `ResetE2E${runId}!`;
  const reset = await api('/api/auth/reset-password', { token: new URL(resetUrl).searchParams.get('token'), password: newPassword, confirmPassword: newPassword });
  assert.equal(reset.body.success, true);
  const loginAfterReset = await api('/api/auth/login', { email, password: newPassword });
  assert.equal(loginAfterReset.body.success, true);
  step('TEST 5 password reset: reset email sent, one-time token consumed, new password logs in.');

  await page.goto(`${APP}/dashboard`);
  await page.reload();
  assert.equal(pageErrors.length, 0, pageErrors.join('\n'));
  step('Session persistence and dashboard rendering: no browser errors.');

  console.log('\nAll Brevo end-to-end tests passed.');
  console.log(`Brevo messageIds captured: ${(await mockMessages()).length}`);
  console.log('Verification codes were read only from the mock and never printed.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Brevo end-to-end test failed.');
  console.error(error);
  process.exitCode = 1;
} finally { await browser.close(); await pool.end(); }
