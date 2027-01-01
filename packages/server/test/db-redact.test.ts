import { expect, test } from 'vitest'
import { redactConnStr, redactError, redactSql, secretField } from '../src/connections/db-redact.js'
import { dbErrorCode } from '../src/connections/db-routes.js'

test.each([
  [
    'postgres://sam:p%40ss@db:5432/app?token=abc&ssl=true',
    'postgres://sam:********@db:5432/app?token=********&ssl=true',
  ],
  ['postgres://sam:p@ss@db', 'postgres://sam:********@db'],
  ['postgres://sam@db:5432/test', 'postgres://sam@db:5432/test'],
  ["host=db Password='two words' port=80", 'host=db Password=******** port=80'],
  ['uid=demo;PWD={ab}}cd};host=db', 'uid=demo;PWD=********;host=db'],
  ['password="one\\" two" token=123', 'password=******** token=********'],
  ['passwd=two\\ words host=db', 'passwd=******** host=db'],
  ["password='unterminated secret; more", 'password=********'],
  ['"privateKey": "two lines\nsecond"', '"privateKey": ********'],
  ['passphrase="abc"tail', 'passphrase=********'],
  ['password=\\"two words\\"', 'password=********'],
  ['user=reader;pwd=one\\;two;db=demo', 'user=reader;pwd=********;db=demo'],
  ['host=x password=\\' + "'unfinished text", 'host=x password=********'],
  ['\\"token\\":\\"not plain\\"', '\\"token\\":********'],
  ['API_KEY=x&access_key=a-long-value', 'API_KEY=********&access_key=********'],
])('masks synthetic DSN %#', (value, expected) => {
  expect(redactConnStr(value)).toBe(expected)
})

test.each([
  ["ALTER ROLE demo PASSWORD 'don''t echo';", 'ALTER ROLE demo PASSWORD ********;'],
  ["SET s3_secret_access_key = E'one\\' two';", 'SET s3_secret_access_key = E********;'],
  ['SET api_token TO $tag$one two$tag$;', 'SET api_token TO ********;'],
  [
    "CREATE OR REPLACE TEMPORARY SECRET demo (TYPE S3, KEY_ID 'x', OTHER 'private')",
    'CREATE OR REPLACE TEMPORARY SECRET ********',
  ],
  ['ALTER USER demo IDENTIFIED BY "two words"', 'ALTER USER demo IDENTIFIED BY ********'],
  ["SET password = 'first' || 'second'", 'SET password = ********'],
  ["CREATE SECRET example (TYPE S3, KEY_ID 'part", 'CREATE SECRET ********'],
  ['SELECT 1', 'SELECT 1'],
])('masks SQL literals %#', (value, expected) => {
  expect(redactSql(value)).toBe(expected)
})

test('registered secrets are literal, longest first, and local to one call', () => {
  const message = new Error('failure: a.*b and a.*b-more; abc; password="example"')
  expect(redactError(message, { password: 'a.*b', privateKey: 'a.*b-more', passphrase: 'abc' })).toBe(
    'failure: ******** and ********; abc; password=********',
  )
  expect(redactError('a.*b')).toBe('a.*b')
  expect(secretField('opaque', true)).toBe(true)
  expect(secretField('host')).toBe(false)
})

test('classifies driver and validation errors without exposing arbitrary codes', () => {
  expect(dbErrorCode(new Error('timeout expired'))).toBe('timeout')
  expect(dbErrorCode(new Error('The server does not support SSL connections'))).toBe('tls_error')
  expect(dbErrorCode({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })).toBe('tls_error')
  expect(dbErrorCode({ code: '__proto__' })).toBe('bad_request')
  expect(dbErrorCode(new SyntaxError('bad JSON'))).toBe('bad_request')
  expect(dbErrorCode(null)).toBe('bad_request')
})
