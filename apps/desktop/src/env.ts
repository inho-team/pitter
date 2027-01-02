/** PITTER_NO_UPDATE_CHECK=1 stops timed update checks. Checking by hand still works. */
export const timedChecksOff = () => process.env.PITTER_NO_UPDATE_CHECK === '1'
