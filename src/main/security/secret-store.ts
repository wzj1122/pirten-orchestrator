import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

let safeStorageImpl: SafeStorageLike | null = null

export function setSafeStorage(impl: SafeStorageLike | null): void {
  safeStorageImpl = impl
}

/**
 * Encrypts sensitive strings (API keys) using OS-backed Electron safeStorage when available,
 * or AES-256-GCM with a local machine-random fallback key in headless/test environments.
 */
export class SecretStore {
  private readonly fallbackKey: Buffer

  constructor(private readonly fallbackKeyPath?: string) {
    this.fallbackKey = this.loadOrCreateFallbackKey()
  }

  private loadOrCreateFallbackKey(): Buffer {
    if (this.fallbackKeyPath && fs.existsSync(this.fallbackKeyPath)) {
      const hex = fs.readFileSync(this.fallbackKeyPath, 'utf8').trim()
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex')
      }
    }
    const key = crypto.randomBytes(32)
    if (this.fallbackKeyPath) {
      fs.mkdirSync(path.dirname(this.fallbackKeyPath), { recursive: true })
      fs.writeFileSync(this.fallbackKeyPath, key.toString('hex'), { mode: 0o600 })
    }
    return key
  }

  encrypt(plainText: string): string {
    if (!plainText) return ''
    if (safeStorageImpl && safeStorageImpl.isEncryptionAvailable()) {
      const encrypted = safeStorageImpl.encryptString(plainText)
      return `safe:${encrypted.toString('base64')}`
    }
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', this.fallbackKey, iv)
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `local:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
  }

  decrypt(cipherText: string): string {
    if (!cipherText) return ''
    if (cipherText.startsWith('safe:')) {
      if (!safeStorageImpl || !safeStorageImpl.isEncryptionAvailable()) {
        throw new Error('OS safeStorage is unavailable to decrypt this secret.')
      }
      const raw = Buffer.from(cipherText.slice(5), 'base64')
      return safeStorageImpl.decryptString(raw)
    }
    if (cipherText.startsWith('local:')) {
      const parts = cipherText.slice(6).split(':')
      if (parts.length !== 3) {
        throw new Error('Corrupted locally encrypted secret.')
      }
      const [ivB64, tagB64, dataB64] = parts
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.fallbackKey,
        Buffer.from(ivB64, 'base64')
      )
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(dataB64, 'base64')),
        decipher.final()
      ])
      return decrypted.toString('utf8')
    }
    return cipherText
  }
}
