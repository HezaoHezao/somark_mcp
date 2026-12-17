import * as os from 'os'

const MAX_LENGTH = 64

/** The backend rejects control characters and labels longer than 64 characters. */
export function cleanDeviceLabel(value: string | undefined): string | undefined {
  if (!value) return undefined
  const printable = value.trim().replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')
  return Array.from(printable).slice(0, MAX_LENGTH).join('').trim() || undefined
}

/** Shown in the workbench's authorization list: explicit value, SOMARK_DEVICE_LABEL, remembered value, machine name. */
export function deviceLabel(explicit?: string, remembered?: string): string | undefined {
  for (const candidate of [explicit, process.env.SOMARK_DEVICE_LABEL, remembered, hostname()]) {
    const label = cleanDeviceLabel(candidate)
    if (label) return label
  }
  return undefined
}

function hostname(): string | undefined {
  try {
    return os.hostname()
  } catch {
    return undefined
  }
}
