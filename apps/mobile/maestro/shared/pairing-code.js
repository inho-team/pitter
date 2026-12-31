// Asks scripts/fake-server.mts for a one-time code. This runs on the computer, not on the phone.
output.code = json(http.post('http://127.0.0.1:47990/code').body).code
