#!/usr/bin/env node
import { writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
const args = process.argv.slice(2)
const get = (flag) => args[args.indexOf(flag) + 1]
writeFileSync('argv.json', JSON.stringify(args))
if (existsSync('hang')) setInterval(() => {}, 1000)
else if (args.includes('-runTests')) {
  writeFileSync(
    get('-testResults'),
    '<test-run passed="1" failed="1" skipped="0"><test-case fullname="Game.Move" result="Failed"><failure><message><![CDATA[Expected <true>]]></message></failure></test-case></test-run>',
  )
  writeFileSync(get('-logFile'), 'test log')
  process.exitCode = 2
} else if (args.includes('-pitterBuildRequest')) {
  const file = get('-pitterBuildRequest')
  const request = JSON.parse(readFileSync(file, 'utf8'))
  const ok = !existsSync('fail')
  writeFileSync(join(dirname(file), 'result.json'), JSON.stringify({ target: request.target, ok, bytes: 42 }))
  if (!ok) process.exitCode = 1
} else if (existsSync('fail')) {
  console.error('Assets/Test.cs(12,5): error CS0001: bad code')
  console.log('token=hidden')
  process.exitCode = 1
} else console.log('Assets/Test.cs(4,1): warning CS1000: sample')
