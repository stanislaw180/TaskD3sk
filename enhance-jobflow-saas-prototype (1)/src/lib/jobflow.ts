export const JOB_STATUSES = ["New", "Waiting for customer", "Scheduled", "On the way", "In progress", "Completed", "Cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const PRIORITIES = ["Low", "Normal", "High", "Urgent"] as const;
export const WORKER_STATUSES = ["Available", "Working", "On the way", "Break", "Offline"] as const;
export const BUSINESS_TYPES = ["Elektryka", "Hydraulika", "HVAC", "Montaż", "Serwis", "Remonty", "Budownictwo", "Inne"];
export const COMPANY_SIZES = ["Tylko ja", "2–5", "6–10", "11–25", "25+"];
export const GOALS = ["Organizację zleceń", "Planowanie pracowników", "Kontakt z klientami", "Kontrolę nad firmą", "Wszystko naraz"];
export const CATEGORIES = ["Electrical", "Plumbing", "HVAC", "Installation", "Maintenance", "Repair", "Renovation"];

export interface Profile { id: string; workspaceId: string; firstName: string; email: string; picture: string; companyName: string; businessType: string; companySize: string; goal: string; onboarded: boolean; }
export interface Customer { id: string; workspaceId: string; name: string; phone: string; email: string; address: string; notes: string; lastContact: string; }
export interface Worker { id: string; workspaceId: string; name: string; role: string; phone: string; email: string; skills: string[]; status: (typeof WORKER_STATUSES)[number]; color: string; picture: string; availability: string; }
export interface Photo { id: string; workspaceId: string; url: string; label: "Before" | "After"; name: string; }
export interface Job { id: string; workspaceId: string; number: number; customerId: string; description: string; address: string; category: string; priority: (typeof PRIORITIES)[number]; workerId: string; date: string; time: string; duration: number; status: JobStatus; photos: Photo[]; notes: { id: string; workspaceId: string; text: string; createdAt: string }[]; materials: { id: string; workspaceId: string; name: string; quantity: number; cost: number }[]; estimatedPrice: number; finalPrice: number | null; timeSpent: number; completionSummary: string; startedAt: string | null; completedAt: string | null; createdAt: string; }
export interface Message { id: string; workspaceId: string; customerId: string; jobId: string; unread: boolean; messages: { id: string; workspaceId: string; text: string; direction: "in" | "out"; createdAt: string }[]; }
export interface Notification { id: string; workspaceId: string; text: string; detail: string; jobId?: string; read: boolean; createdAt: string; type: "job" | "message" | "team"; }
export interface WorkspaceData { version: 1; id: string; profile: Profile; customers: Customer[]; workers: Worker[]; jobs: Job[]; messages: Message[]; notifications: Notification[]; settings: { weekStartsMonday: boolean; compactView: boolean; notificationsEnabled: boolean; workerId: string; }; updatedAt: string; }

export function uid() { return crypto.randomUUID(); }
export function dateKey(date = new Date()) { const y = date.getFullYear(); const m = String(date.getMonth() + 1).padStart(2, "0"); const d = String(date.getDate()).padStart(2, "0"); return `${y}-${m}-${d}`; }
export function addDays(date: string, days: number) { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + days); return dateKey(d); }
export function weekDays(date: string, monday = true) { const d = new Date(`${date}T12:00:00`); const start = monday ? (d.getDay() + 6) % 7 : d.getDay(); return Array.from({ length: 7 }, (_, i) => addDays(date, i - start)); }
export function formatDate(date: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) { return new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", options); }
export function money(value: number) { return new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 }).format(value) + " zł"; }
export function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(n => n[0]).join("").toUpperCase(); }
export function isOverdue(job: Job) { return !["Completed", "Cancelled", "New", "Waiting for customer"].includes(job.status) && new Date(`${job.date}T${job.time}`).getTime() + job.duration * 60000 < Date.now(); }
export function city(address: string) { return address.split(",").pop()?.trim() || address; }
export function statusClass(status: string) { return ({ "Completed": "green", "Available": "green", "In progress": "blue", "Working": "blue", "Scheduled": "purple", "On the way": "amber", "Waiting for customer": "amber", "Break": "amber", "Cancelled": "gray", "Offline": "gray", "New": "gray" } as Record<string, string>)[status] || "gray"; }
export function customerRevenue(data: WorkspaceData, id: string) { return data.jobs.filter(j => j.customerId === id && j.status === "Completed").reduce((sum, j) => sum + (j.finalPrice ?? j.estimatedPrice), 0); }
export function readFileAsDataURL(file: File): Promise<string> { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); }); }

export function makeDemo(email = "stas@mazovia.pl", firstName = "Staś", existingId?: string): WorkspaceData {
  const id = existingId || uid(); const today = dateKey(); const now = new Date().toISOString();
  const profile: Profile = { id: uid(), workspaceId: id, firstName, email, picture: "", companyName: "Mazovia Services", businessType: "Elektryka", companySize: "2–5", goal: "Wszystko naraz", onboarded: true };
  const customerSeeds = [
    ["Jan Kowalski", "+48 501 234 567", "jan.kowalski@gmail.com", "ul. Marszałkowska 24, Warsaw"],
    ["Anna Zielińska", "+48 602 345 678", "anna.zielinska@gmail.com", "ul. Kościuszki 18, Żyrardów"],
    ["Piotr Wiśniewski", "+48 503 456 789", "piotr.wisniewski@gmail.com", "ul. Sienkiewicza 7, Grodzisk Mazowiecki"],
    ["Katarzyna Wójcik", "+48 604 567 890", "k.wojcik@gmail.com", "ul. Prusa 12, Pruszków"],
    ["Tomasz Lewandowski", "+48 505 678 901", "t.lewandowski@gmail.com", "ul. Spacerowa 3, Milanówek"],
    ["Magdalena Kamińska", "+48 606 789 012", "magda.kaminska@gmail.com", "ul. Wilcza 42, Warsaw"],
    ["Michał Dąbrowski", "+48 507 890 123", "michal.dabrowski@gmail.com", "ul. 1 Maja 29, Żyrardów"],
    ["Agnieszka Nowicka", "+48 608 901 234", "a.nowicka@gmail.com", "ul. Królewska 15, Grodzisk Mazowiecki"],
    ["Robert Mazur", "+48 509 012 345", "robert.mazur@gmail.com", "ul. Lipowa 8, Pruszków"],
    ["Ewa Kaczmarek", "+48 610 123 456", "ewa.kaczmarek@gmail.com", "ul. Leśna 21, Milanówek"],
  ];
  const customers: Customer[] = customerSeeds.map((s, i) => ({ id: uid(), workspaceId: id, name: s[0], phone: s[1], email: s[2], address: s[3], notes: i === 0 ? "Prefers a call before arrival. Parking available in the courtyard." : i === 1 ? "Returning customer. Please use the side entrance." : "", lastContact: addDays(today, -(i % 4)) }));
  const workers: Worker[] = [
    { id: uid(), workspaceId: id, name: "Adam Nowak", role: "Lead electrician", phone: "+48 511 222 333", email: "adam@mazovia.pl", skills: ["Electrical", "Installation"], status: "Working", color: "peach", picture: "", availability: "Mon–Fri, 08:00–17:00" },
    { id: uid(), workspaceId: id, name: "Kuba Kowalski", role: "Service technician", phone: "+48 522 333 444", email: "kuba@mazovia.pl", skills: ["Repair", "Maintenance"], status: "Available", color: "lavender", picture: "", availability: "Mon–Fri, 08:00–16:00" },
    { id: uid(), workspaceId: id, name: "Marek Wiśniewski", role: "Installation specialist", phone: "+48 533 444 555", email: "marek@mazovia.pl", skills: ["Installation", "HVAC"], status: "On the way", color: "mint", picture: "", availability: "Mon–Sat, 09:00–17:00" },
    { id: uid(), workspaceId: id, name: "Ola Wójcik", role: "Field technician", phone: "+48 544 555 666", email: "ola@mazovia.pl", skills: ["Plumbing", "Maintenance"], status: "Working", color: "pink", picture: "", availability: "Mon–Fri, 08:00–17:00" },
  ];
  const descriptions = ["Electrical installation", "Lighting installation", "Electrical inspection", "Office electrical work", "Boiler maintenance", "Socket replacement", "AC unit service", "Fault repair", "Kitchen lighting installation", "Bathroom plumbing repair", "Electrical safety inspection", "Fuse board repair"];
  const jobs: Job[] = [];
  const create = (i: number, offset: number, status: JobStatus, time: string) => {
    const ci = i % customers.length; const description = descriptions[i % descriptions.length]; const completed = status === "Completed";
    jobs.push({ id: uid(), workspaceId: id, number: 1024 + i, customerId: customers[ci].id, description, address: customers[ci].address, category: i % 12 === 4 ? "Maintenance" : i % 12 === 6 ? "HVAC" : i % 12 === 9 ? "Plumbing" : "Electrical", priority: i === 11 ? "Urgent" : i % 5 === 0 ? "High" : "Normal", workerId: workers[i % workers.length].id, date: addDays(today, offset), time, duration: 90 + (i % 3) * 30, status, photos: [], notes: [{ id: uid(), workspaceId: id, text: i === 0 ? "Customer will be home from 08:00. Bring a voltage tester and installation kit." : "Call the customer 15 minutes before arrival.", createdAt: now }], materials: completed ? [{ id: uid(), workspaceId: id, name: "Service supplies", quantity: 1, cost: 45 }] : [], estimatedPrice: 250 + (i % 7) * 150, finalPrice: completed ? 250 + (i % 7) * 150 : null, timeSpent: completed ? 90 : 0, completionSummary: completed ? "Work completed and tested. Customer confirmed everything is working correctly." : "", startedAt: completed ? `${addDays(today, offset)}T${time}:00` : null, completedAt: completed ? `${addDays(today, offset)}T${time}:00` : null, createdAt: now });
  };
  for (let i = 0; i < 12; i++) create(i, 0, i < 7 ? "Completed" : i < 10 ? "In progress" : i === 10 ? "Waiting for customer" : "Scheduled", ["08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "09:00", "11:30", "13:00", "15:00", "06:00"][i]);
  for (let i = 12; i < 24; i++) create(i, 1 + Math.floor((i - 12) / 3), i === 22 ? "New" : "Scheduled", ["08:00", "10:30", "14:00"][i % 3]);
  for (let i = 24; i < 40; i++) create(i, -(1 + Math.floor((i - 24) / 3)), "Completed", ["08:00", "11:00", "14:00"][i % 3]);
  jobs[9].workerId = workers[3].id;
  jobs[10].customerId = customers[1].id;
  jobs[10].address = customers[1].address;
  jobs[10].workerId = workers[1].id;
  jobs[11].workerId = workers[2].id;
  const messages: Message[] = [
    { id: uid(), workspaceId: id, customerId: customers[0].id, jobId: jobs[0].id, unread: true, messages: [{ id: uid(), workspaceId: id, text: "Good morning! Could you give me a call before the team arrives? The gate code is 2418.", direction: "in", createdAt: now }] },
    { id: uid(), workspaceId: id, customerId: customers[1].id, jobId: jobs[10].id, unread: true, messages: [{ id: uid(), workspaceId: id, text: "Hello, could you confirm the price for the inspection? Thank you!", direction: "in", createdAt: new Date(Date.now() - 25 * 3600000).toISOString() }] },
    { id: uid(), workspaceId: id, customerId: customers[4].id, jobId: jobs[14].id, unread: false, messages: [{ id: uid(), workspaceId: id, text: "Tomorrow at 14:00 works perfectly. See you then!", direction: "in", createdAt: now }, { id: uid(), workspaceId: id, text: "Great, Tomasz. Marek will be with you at 14:00. Have a good day!", direction: "out", createdAt: now }] },
    { id: uid(), workspaceId: id, customerId: customers[3].id, jobId: jobs[9].id, unread: false, messages: [{ id: uid(), workspaceId: id, text: "Thank you for the quick repair. Everything works great now.", direction: "in", createdAt: now }] },
  ];
  const notifications: Notification[] = [
    { id: uid(), workspaceId: id, text: "A customer is waiting for a response", detail: "Anna Zielińska · Inspection quote requested", jobId: jobs[10].id, read: false, createdAt: now, type: "message" },
    { id: uid(), workspaceId: id, text: "Check job #1035", detail: "Fuse board repair · Scheduled for 06:00 today", jobId: jobs[11].id, read: false, createdAt: now, type: "job" },
    { id: uid(), workspaceId: id, text: "Adam completed a job", detail: "Electrical installation · Jan Kowalski", jobId: jobs[0].id, read: false, createdAt: now, type: "team" },
  ];
  return { version: 1, id, profile, customers, workers, jobs, messages, notifications, settings: { weekStartsMonday: true, compactView: false, notificationsEnabled: true, workerId: workers[0].id }, updatedAt: now };
}

export function makeEmptyWorkspace(id: string, firstName: string, email: string, companyName: string): WorkspaceData {
  const now = new Date().toISOString();
  return { version: 1, id, profile: { id: uid(), workspaceId: id, firstName, email, picture: "", companyName, businessType: "Elektryka", companySize: "2–5", goal: "Wszystko naraz", onboarded: false }, customers: [], workers: [], jobs: [], messages: [], notifications: [], settings: { weekStartsMonday: true, compactView: false, notificationsEnabled: true, workerId: "" }, updatedAt: now };
}

export function seedWorkspaceDemo(data: WorkspaceData): WorkspaceData {
  const seeded = makeDemo(data.profile.email, data.profile.firstName, data.id);
  return { ...data, customers: seeded.customers, workers: seeded.workers, jobs: seeded.jobs, messages: seeded.messages, notifications: seeded.notifications, settings: seeded.settings, profile: { ...data.profile, onboarded: true }, updatedAt: new Date().toISOString() };
}

export const AI_QUESTIONS = ["Summarize today's work.", "Show me all unfinished jobs.", "Who has the fewest jobs tomorrow?", "Which customers are waiting for a response?", "Show me overdue jobs.", "How many jobs did we complete this week?"];
export function answerQuestion(question: string, data: WorkspaceData): { text: string; jobs: string[] } {
  const q = question.toLowerCase(); const today = dateKey(); const active = data.jobs.filter(j => !["Completed", "Cancelled"].includes(j.status));
  if (q.includes("fewest") || q.includes("tomorrow") || q.includes("available")) {
    const tomorrow = addDays(today, 1); const counts = data.workers.map(w => ({ worker: w, jobs: data.jobs.filter(j => j.workerId === w.id && j.date === tomorrow && j.status !== "Cancelled") })).sort((a, b) => a.jobs.length - b.jobs.length);
    if (!counts.length) return { text: "Your team is empty. Add a worker to compare tomorrow's workload.", jobs: [] };
    return { text: `${counts[0].worker.name} has the lightest schedule tomorrow with ${counts[0].jobs.length} job${counts[0].jobs.length === 1 ? "" : "s"}.\n\n${counts.map(c => `${c.worker.name}: ${c.jobs.length} jobs`).join("\n")}\n\nYou can assign more work from the Calendar or Jobs page.`, jobs: counts[0].jobs.map(j => j.id) };
  }
  if (q.includes("overdue") || q.includes("late")) { const overdue = data.jobs.filter(isOverdue); return { text: overdue.length ? `${overdue.length} job${overdue.length === 1 ? " needs" : "s need"} your attention. These jobs have passed their scheduled end time and have not been completed. Check in with the assigned workers or update the schedule.` : "You're on track! No scheduled jobs are currently overdue.", jobs: overdue.map(j => j.id) }; }
  if (q.includes("waiting") || q.includes("response") || q.includes("customer")) { const waiting = data.jobs.filter(j => j.status === "Waiting for customer"); const unread = data.messages.filter(m => m.unread); return { text: `There ${waiting.length === 1 ? "is" : "are"} ${waiting.length} job${waiting.length === 1 ? "" : "s"} waiting for a customer, and ${unread.length} unread conversation${unread.length === 1 ? "" : "s"}.\n\n${unread.map(m => `${data.customers.find(c => c.id === m.customerId)?.name}: “${m.messages.at(-1)?.text}”`).join("\n\n") || "All conversations are up to date."}`, jobs: waiting.map(j => j.id) }; }
  if (q.includes("unfinished") || q.includes("incomplete")) return { text: `You have ${active.length} unfinished jobs across your workspace. ${active.filter(j => j.status === "In progress").length} are in progress, ${active.filter(j => j.status === "Scheduled").length} are scheduled, and ${active.filter(j => ["New", "Waiting for customer", "On the way"].includes(j.status)).length} are in other active stages. Here are the jobs to keep on your radar.`, jobs: active.map(j => j.id) };
  if (q.includes("week") || q.includes("revenue") || q.includes("performance")) { const days = weekDays(today, data.settings.weekStartsMonday); const done = data.jobs.filter(j => days.includes(j.date) && j.status === "Completed"); return { text: `Your team has completed ${done.length} jobs this week, generating ${money(done.reduce((s, j) => s + (j.finalPrice ?? j.estimatedPrice), 0))} in recorded job revenue.\n\n${data.workers.map(w => `${w.name}: ${done.filter(j => j.workerId === w.id).length} completed`).join("\n")}`, jobs: done.slice(0, 5).map(j => j.id) }; }
  if (q.includes("today") || q.includes("summar") || q.includes("hello") || q.includes("hi")) { const jobs = data.jobs.filter(j => j.date === today); return { text: `Here's your day at a glance, ${data.profile.firstName}.\n\n• ${jobs.length} jobs on today's schedule\n• ${jobs.filter(j => j.status === "Completed").length} completed\n• ${jobs.filter(j => j.status === "In progress").length} in progress\n• ${jobs.filter(j => j.status === "Waiting for customer").length} waiting for a customer\n• ${jobs.filter(isOverdue).length} overdue\n\n${data.workers.filter(w => w.status === "Available").length} team members are available. ${data.messages.filter(m => m.unread).length} conversations need a reply.`, jobs: jobs.filter(j => j.status !== "Completed").slice(0, 4).map(j => j.id) }; }
  return { text: "I'm a demo assistant that reads your actual workspace data, not a connected AI service. I can summarize today, find unfinished or overdue jobs, compare tomorrow's worker schedules, show waiting customers, or report this week's completed jobs. Try one of the suggested questions.", jobs: [] };
}
