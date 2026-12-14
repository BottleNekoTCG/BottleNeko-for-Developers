import { ReadStream } from 'node:tty'
import { hashPassword } from '../server/security.mjs'

const stdin = process.stdin
if (stdin instanceof ReadStream && stdin.isTTY) {
  process.stderr.write('請輸入管理員密碼（輸入時隱藏，至少 20 個字元）\n')
  stdin.setRawMode(true)
}
stdin.setEncoding('utf8')

let password = ''
try {
  for await (const chunk of stdin) {
    for (const character of chunk) {
      if (character === '\u0003') process.exit(130)
      if (character === '\u007f' || character === '\b') password = password.slice(0, -1)
      else if (character === '\r' || character === '\n') break
      else password += character
    }
    if (chunk.includes('\n') || chunk.includes('\r')) break
  }
} finally {
  if (stdin.isTTY) stdin.setRawMode(false)
}
if (password.length < 20 || password.length > 256) {
  process.stderr.write('密碼長度必須介於 20 到 256 個字元。\n')
  process.exit(1)
}
process.stdout.write(`ADMIN_PASSWORD_HASH=${hashPassword(password)}\n`)
