// Sets the admin PIN of scripts/fake-server.mts, as a person would do on the computer.
// Maestro refuses a POST without a body.
http.post('http://127.0.0.1:47990/pin', { body: '{}' })
