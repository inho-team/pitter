// Asks scripts/fake-server.mts for a one-time code. This runs on the computer, not on the phone.
// Maestro refuses a POST without a body.
output.code = json(http.post('http://127.0.0.1:47990/code', { body: '{}' }).body).code
