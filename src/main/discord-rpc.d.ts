declare module 'discord-rpc' {
  export interface Presence {
    state?: string
    details?: string
    startTimestamp?: number | Date
    endTimestamp?: number | Date
    largeImageKey?: string
    largeImageText?: string
    smallImageKey?: string
    smallImageText?: string
    instance?: boolean
  }

  export interface ClientOptions {
    transport: 'ipc' | 'websocket'
  }

  export class Client {
    constructor(options: ClientOptions)
    on(event: 'ready' | 'disconnected' | 'error' | string, listener: (...args: unknown[]) => void): this
    login(options: { clientId: string }): Promise<this>
    setActivity(args?: Presence, pid?: number): Promise<unknown>
    clearActivity(pid?: number): Promise<unknown>
    destroy(): Promise<void>
  }

  export function register(id: string): boolean
}
