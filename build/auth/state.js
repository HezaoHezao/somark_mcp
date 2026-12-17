/**
 * Non-secret bookkeeping in ~/.somark/<service>.json: which site holds the session, when an API key was
 * first seen (as a hash), the device label and the device id. Tokens and keys never go here.
 */
import { createHash, randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { asRecord } from './request.js';
const DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;
export function stateDir() {
    return path.join(os.homedir(), '.somark');
}
export class StateFile {
    constructor(service, dir = stateDir()) {
        this.file = path.join(dir, `${service}.json`);
    }
    read() {
        try {
            return (asRecord(JSON.parse(fs.readFileSync(this.file, 'utf-8'))) ?? {});
        }
        catch {
            return {};
        }
    }
    update(change) {
        const state = this.read();
        change(state);
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const temporary = `${this.file}.${randomUUID()}.tmp`;
        fs.writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf-8', mode: 0o600 });
        try {
            fs.renameSync(temporary, this.file);
        }
        catch (err) {
            fs.rmSync(temporary, { force: true });
            throw err;
        }
    }
    /** This device's id, made and saved the first time. Undefined when it cannot be saved: an id that changes every time is no use. */
    deviceId() {
        const known = this.read().deviceId;
        if (typeof known === 'string' && DEVICE_ID.test(known))
            return known;
        const created = randomBytes(24).toString('base64url');
        try {
            this.update(state => {
                state.deviceId = created;
            });
        }
        catch {
            return undefined;
        }
        return created;
    }
    /** When this key value was first seen in this place. A changed value counts as newly configured. */
    seenAt(source, key, now) {
        const known = this.read().seenKeys?.[source];
        if (known?.hash === hashOf(key) && typeof known.at === 'number')
            return known.at;
        this.markKey(source, key, now);
        return now;
    }
    /** The user configured this key just now, even if the same value was there before. */
    markKey(source, key, now) {
        try {
            this.update(state => {
                state.seenKeys = { ...state.seenKeys, [source]: { hash: hashOf(key), at: now } };
            });
        }
        catch {
            // A read-only home directory must not stop a request.
        }
    }
}
function hashOf(value) {
    return createHash('sha256').update(value, 'utf-8').digest('hex');
}
//# sourceMappingURL=state.js.map