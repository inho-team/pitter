import { runHolder } from './host/holder.js'
import { main } from './main.js'

if (process.argv[2] === '--pitter-holder') {
  await runHolder(process.argv[3]!, process.argv[4]!, Number(process.argv[5]))
} else {
  await main(process.argv.slice(2)).catch((e: Error) => {
    console.error(e.message)
    process.exitCode = 1
  })
}
