/**
 * Gjenoppretter lagoppsettet i klartekst: src/data/roster.enc.json -> private/roster.json (ligger IKKE i git)
 *
 *   npm run decrypt-roster [-- oppmote.csv]
 *
 * Brukes én gang på en ny maskin, så «npm run export_all» kan fylle inn draktnummer og kallenavn uten salt.
 * Hver person er kryptert med en nøkkel fra fullt navn + saltet, så bare personer som står i oppmøtefila kan
 * låses opp. Uten argument brukes den nyeste oppmote_alle_*.csv i ~/Downloads.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { unlock, type RosterEntry, type SealedEntry } from '../src/lib/rosterCrypto.ts'

const src = new URL('../src/data/roster.enc.json', import.meta.url)
const dst = new URL('../private/roster.json', import.meta.url)

if (existsSync(dst)) throw new Error('private/roster.json finnes allerede – flytt eller slett den først, så den ikke overskrives.')

const downloads = join(homedir(), 'Downloads')
const csvFile =
  process.argv[2] ??
  readdirSync(downloads)
    .filter(f => /^oppmote_alle_.*\.csv$/.test(f))
    .map(f => join(downloads, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
if (!csvFile) throw new Error('Fant ingen oppmote_alle_*.csv i ~/Downloads. Kjør «npm run export_all» først, eller oppgi fila.')

// Navnene står i første kolonne (overskriften hoppes over)
const names = readFileSync(csvFile, 'utf8')
  .split(/\r?\n/)
  .slice(1)
  .map(l => (l.startsWith('"') ? l.slice(1, l.indexOf('"', 1)) : l.split(',')[0]).trim())
  .filter(n => n && !/^\d+$/.test(n))

/** Leser en linje fra terminalen uten å vise det som skrives */
function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process
    if (!stdin.isTTY) return reject(new Error('Kjør skriptet i en vanlig terminal (trenger tastatur for å skrive saltet).'))
    stdout.write(prompt)
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    let value = ''
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false)
          stdin.pause()
          stdin.off('data', onData)
          stdout.write('\n')
          return resolve(value)
        }
        if (c === '\u0003') process.exit(130) // Ctrl+C
        if (c === '\u007f') value = value.slice(0, -1) // Backspace
        else value += c
      }
    }
    stdin.on('data', onData)
  })
}

const sealed = JSON.parse(readFileSync(src, 'utf8')) as SealedEntry[]
const salt = await askHidden('Salt: ')
const found = await unlock(sealed, names, salt)
if (!found.size) throw new Error('Ingen treff – feil salt, eller fila er fra et annet lag.')

const entries: RosterEntry[] = [...found.values()].sort((a, b) => a.full.localeCompare(b.full, 'nb'))
mkdirSync(new URL('../private/', import.meta.url), { recursive: true })
writeFileSync(dst, JSON.stringify(entries, null, 2) + '\n')
console.log(`Låste opp ${found.size} av ${sealed.length} personer fra ${csvFile} -> private/roster.json`)
if (found.size < sealed.length) console.log(`${sealed.length - found.size} står ikke i oppmøtefila (f.eks. sluttet) og er ikke med.`)
