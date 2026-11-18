// Creates demo customers through the real HTTP API (register, verify, KYC,
// admin approval). Sandbox only: the dev verification codes come back in the
// API responses, exactly as the UI shows them.
//
//   node backend/scripts/seed-demo.mjs          (backend must be running)
//
// Safe to re-run: customers that already exist are skipped (their email or
// mobile is "already in use"). The shared password is printed at the end.
const API = process.env.API_URL ?? "http://localhost:3001";
const KYC_ADMIN = "Neha Kulkarni";
export const DEMO_PASSWORD = "Demo@12345";

const DEMO = [
  { firstName: "Aarav", lastName: "Kapoor", email: "aarav.kapoor@nexus-demo.example", mobile: "9820011001", dob: "1988-04-12", city: "Mumbai", pincode: "400001" },
  { firstName: "Priya", lastName: "Sharma", email: "priya.sharma@nexus-demo.example", mobile: "9820011002", dob: "1991-09-03", city: "Pune", pincode: "411001" },
  { firstName: "Meera", lastName: "Kapoor", email: "meera.kapoor@nexus-demo.example", mobile: "9820011003", dob: "1958-01-20", city: "Mumbai", pincode: "400001" },
  { firstName: "Tanya", lastName: "Mehta", email: "tanya.mehta@nexus-demo.example", mobile: "9820011004", dob: "1993-06-15", city: "Mumbai", pincode: "400001" },
];

class Session {
  cookie = "";
  async call(method, path, body, headers = {}) {
    const res = await fetch(API + path, {
      method,
      headers: { "content-type": "application/json", ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, json };
  }
}

async function seed(c) {
  const s = new Session();
  const name = `${c.firstName} ${c.lastName}`;
  const reg = await s.call("POST", "/registration/submit", {
    email: c.email, mobile: c.mobile, firstName: c.firstName, lastName: c.lastName, password: DEMO_PASSWORD, consentAccepted: true,
  });
  if (!reg.ok) { console.log(`- ${name}: skipped (${reg.json?.message ?? reg.status})`); return; }

  const em = await s.call("POST", "/verification/email/send", {});
  await s.call("POST", "/verification/email/confirm", { token: em.json.devToken });
  const mo = await s.call("POST", "/verification/mobile/send-otp", {});
  await s.call("POST", "/verification/mobile/confirm-otp", { otp: mo.json.devOtp });

  const draft = await s.call("POST", "/kyc/draft", {
    step: "3",
    personalInfo: { panName: name, aadhaarName: name, dob: c.dob },
    address: { line1: "1 Demo Street", city: c.city, pincode: c.pincode },
    documents: { panNumber: "ABCPE1234F", aadhaarNumber: "123456789012" },
  });
  if (!draft.ok) throw new Error(`${name}: KYC draft failed ${draft.status} ${JSON.stringify(draft.json)}`);
  const sub = await s.call("POST", "/kyc/submit", {});
  if (!sub.ok) throw new Error(`${name}: KYC submit failed ${sub.status} ${JSON.stringify(sub.json)}`);
  const ok = await s.call("POST", `/admin/kyc/${sub.json.id}/approve`, { note: "Demo seed" }, { "x-admin-id": KYC_ADMIN });
  if (!ok.ok) throw new Error(`${name}: KYC approve failed ${ok.status} ${JSON.stringify(ok.json)}`);

  const overview = await s.call("GET", "/banking/overview");
  console.log(`- ${name}: created. Customer ID ${overview.json?.customer?.customerNumber ?? "?"}`);
}

console.log(`Seeding demo customers at ${API} ...`);
for (const c of DEMO) await seed(c);
console.log(`\nSign in at /login with the email, mobile or Customer ID, password: ${DEMO_PASSWORD}`);
for (const c of DEMO) console.log(`  ${c.firstName} ${c.lastName}: ${c.email}  /  ${c.mobile}`);
