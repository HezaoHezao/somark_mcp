/** Stands in for @napi-rs/keyring. Entries live in the JSON file named by FAKE_KEYRING. */
import * as fs from 'fs'

const file = process.env.FAKE_KEYRING

function read() {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : {}
}

class Entry {
    constructor(service, user) {
        if (process.env.FAKE_KEYRING_BROKEN) {
            throw new Error('no keyring')
        }
        this.id = `${service}/${user}`
    }
    getPassword() {
        return read()[this.id] ?? null
    }
    setPassword(value) {
        fs.writeFileSync(file, JSON.stringify({ ...read(), [this.id]: value }))
    }
    deletePassword() {
        const { [this.id]: gone, ...rest } = read()
        fs.writeFileSync(file, JSON.stringify(rest))
        return gone !== undefined
    }
}

export default { Entry }
