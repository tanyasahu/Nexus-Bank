// Reads payer and payee balances straight from the sandbox API (Maestro's JS `http`).
// Sandbox sign-in returns the session cookie; it is sent back by hand here.
// Sets output[PREFIX].payer / .payee = primary account balance in paise.
function balance(id, password) {
  var login = http.post(API_URL + '/auth/login', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerIdOrMobile: id, password: password }),
  });
  if (!login.ok) throw new Error('login failed for ' + id + ': ' + login.status);
  var setCookie = login.headers['set-cookie'] || login.headers['Set-Cookie'];
  var cookie = [].concat(setCookie).map(function (c) { return String(c).split(';')[0]; }).join('; ');
  var res = http.get(API_URL + '/banking/overview', { headers: { Cookie: cookie } });
  if (!res.ok) throw new Error('overview failed for ' + id + ': ' + res.status);
  var accounts = json(res.body).accounts;
  var primary = accounts.filter(function (a) { return a.isPrimary; })[0] || accounts[0];
  return primary.balancePaise;
}
output[PREFIX] = { payer: balance(PAYER_ID, PAYER_PASSWORD), payee: balance(PAYEE_ID, PAYEE_PASSWORD) };
