import { io, Socket } from 'socket.io-client';
import { AppConfig } from '@/constants/config';
import { Storage } from '@/utils/storage';
import { AlertItem } from '@/types/alert';

export interface TelemetrySocketPayload {
  pondId: string;
  readingId?: string;
  id?: string;
  deviceId?: string;
  deviceUid?: string;
  ph?: number;
  dissolvedOxygenMgL?: number;
  do?: number;
  temperatureC?: number;
  temperature?: number;
  salinityPpt?: number;
  salinity?: number;
  ammoniaMgL?: number;
  nh3?: number;
  turbidityNtu?: number;
  turbidity?: number;
  isBuffered?: boolean;
  measuredAt?: string;
  emittedAt?: string;
  rawData?: Record<string, unknown>;
}

export interface FeederStatusSocketPayload {
  pondId?: string;
  recordId?: string;
  id?: string;
  scheduleId?: string | null;
  deviceId?: string;
  deviceUid?: string;
  status?: string;
  mode?: string;
  command?: string;
  hopperKg?: number;
  requestedAmountKg?: number;
  actualAmountKg?: number | null;
  feedAmountKg?: number;
  progressPercent?: number;
  rpm?: number;
  safetyDecision?: string;
  reason?: string;
  stoppedReason?: string | null;
  finishedAt?: string | null;
  timestamp?: string;
  emittedAt?: string;
}

export interface FeedingCompletedSocketPayload {
  pondId: string;
  recordId?: string;
  status?: string;
  actualAmountKg?: number | null;
  stoppedReason?: string | null;
  finishedAt?: string | null;
  emittedAt?: string;
}

export interface DeviceStatusSocketPayload {
  deviceId: string;
  deviceUid?: string;
  pondId?: string | null;
  name?: string;
  type?: string;
  status?: string;
  mode?: string;
  lastSeenAt?: string | null;
  rssi?: number;
  reason?: string;
  emittedAt?: string;
}

type Unsubscribe = () => void;

class SocketService {
  private socket: Socket | null = null;
  private activePondId: string | null = null;
  private currentToken: string | null = null;
  private connectPromise: Promise<void> | null = null;
  private reconnectAttemptHandler: (() => void) | null = null;

  private telemetryListeners = new Set<(payload: TelemetrySocketPayload) => void>();
  private feederStatusListeners = new Set<(payload: FeederStatusSocketPayload) => void>();
  private feedingCompletedListeners = new Set<(payload: FeedingCompletedSocketPayload) => void>();
  private alertNewListeners = new Set<(payload: AlertItem) => void>();
  private deviceStatusListeners = new Set<(payload: DeviceStatusSocketPayload) => void>();
  private connectionListeners = new Set<(connected: boolean, reason?: string) => void>();

  private notifyConnection(connected: boolean, reason?: string): void {
    this.connectionListeners.forEach((handler) => handler(connected, reason));
  }

  private resolveSocketOrigin(): string {
    const raw = (AppConfig.socketUrl || AppConfig.apiBaseUrl || '').trim().replace(/\/+$/, '');
    // socket.io-client handles http(s) origins most reliably across React Native & Web transports
    return raw.replace(/^ws:/i, 'http:').replace(/^wss:/i, 'https:');
  }

  isConnected(): boolean {
    return Boolean(this.socket?.connected);
  }

  async connect(): Promise<void> {
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = (async () => {
      try {
        const token = await Storage.getItem(AppConfig.storageKeys.authToken);
        if (!token || token === 'offline_session_shrimpmate') {
          this.disconnect();
          return;
        }

        // Backend EventsGateway verifies client.handshake.auth.token directly (no 'Bearer ' prefix)
        const rawToken = token.replace(/^Bearer\s+/i, '').trim();
        if (!rawToken) {
          this.disconnect();
          return;
        }

        if (this.socket && this.currentToken === rawToken) {
          if (!this.socket.connected) {
            this.socket.connect();
          }
          return;
        }

        if (this.socket) {
          if (this.reconnectAttemptHandler) {
            this.socket.io.off('reconnect_attempt', this.reconnectAttemptHandler);
            this.reconnectAttemptHandler = null;
          }
          this.socket.removeAllListeners();
          this.socket.disconnect();
          this.socket = null;
        }

        const baseUrl = this.resolveSocketOrigin();
        this.currentToken = rawToken;

        const socket = io(`${baseUrl}/`, {
          transports: ['websocket', 'polling'],
          auth: { token: rawToken },
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 10000,
          timeout: 10000,
        });

        this.reconnectAttemptHandler = () => {
          void (async () => {
            try {
              const latestToken = await Storage.getItem(AppConfig.storageKeys.authToken);
              if (!latestToken || latestToken === 'offline_session_shrimpmate') {
                return;
              }
              const nextRaw = latestToken.replace(/^Bearer\s+/i, '').trim();
              if (nextRaw && this.socket === socket) {
                this.currentToken = nextRaw;
                socket.auth = { token: nextRaw };
              }
            } catch {
              // Ignore storage read errors during reconnect attempt
            }
          })();
        };
        socket.io.on('reconnect_attempt', this.reconnectAttemptHandler);

        socket.on('connect', () => {
          if (__DEV__) {
            console.log(`[WS] Connected (${socket.id}) -> ${baseUrl}`);
          }
          this.notifyConnection(true);
          if (this.activePondId) {
            this.emitJoinPond(socket, this.activePondId);
          }
        });

        socket.on('disconnect', (reason: string) => {
          if (__DEV__) {
            console.warn(`[WS] Disconnected: ${reason}`);
          }
          this.notifyConnection(false, reason);
        });

        socket.on('connect_error', (err: Error) => {
          if (__DEV__) {
            console.warn(`[WS] Connect error (${baseUrl}): ${err?.message || err}`);
          }
          this.notifyConnection(false, err?.message || 'connect_error');
        });

        socket.on('error', (err: unknown) => {
          if (__DEV__) {
            console.warn('[WS] Server error event:', err);
          }
        });

        const forwardTelemetry = (payload: TelemetrySocketPayload) => {
          this.telemetryListeners.forEach((handler) => handler(payload));
        };
        socket.on('telemetry:update', forwardTelemetry);
        socket.on('telemetry:new', forwardTelemetry);

        const forwardFeederStatus = (payload: FeederStatusSocketPayload) => {
          this.feederStatusListeners.forEach((handler) => handler(payload));
        };
        socket.on('feeder:status', forwardFeederStatus);
        socket.on('feeding:progress', forwardFeederStatus);

        socket.on('feeding:completed', (payload: FeedingCompletedSocketPayload) => {
          this.feedingCompletedListeners.forEach((handler) => handler(payload));
        });

        socket.on('alert:new', (payload: AlertItem) => {
          this.alertNewListeners.forEach((handler) => handler(payload));
        });

        socket.on('device:status', (payload: DeviceStatusSocketPayload) => {
          this.deviceStatusListeners.forEach((handler) => handler(payload));
        });

        this.socket = socket;
      } finally {
        this.connectPromise = null;
      }
    })();

    return this.connectPromise;
  }

  private emitJoinPond(socket: Socket, pondId: string): void {
    socket.emit('join:pond', { pondId }, (ack?: { success?: boolean; message?: string }) => {
      if (__DEV__ && ack && ack.success === false) {
        console.warn(`[WS] join:pond rejected for ${pondId}:`, ack.message);
      }
    });
  }

  disconnect(): void {
    if (this.activePondId && this.socket?.connected) {
      this.socket.emit('leave:pond', { pondId: this.activePondId });
    }
    this.activePondId = null;
    this.currentToken = null;
    if (this.socket) {
      if (this.reconnectAttemptHandler) {
        this.socket.io.off('reconnect_attempt', this.reconnectAttemptHandler);
        this.reconnectAttemptHandler = null;
      }
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
      this.notifyConnection(false, 'manual_disconnect');
    }
  }

  joinPond(pondId: string): void {
    if (!pondId) return;
    const prevPondId = this.activePondId;
    if (prevPondId && prevPondId !== pondId && this.socket?.connected) {
      this.socket.emit('leave:pond', { pondId: prevPondId });
    }
    this.activePondId = pondId;
    if (this.socket?.connected) {
      this.emitJoinPond(this.socket, pondId);
    }
  }

  leavePond(pondId?: string): void {
    const targetPondId = pondId ?? this.activePondId;
    if (targetPondId && this.socket?.connected) {
      this.socket.emit('leave:pond', { pondId: targetPondId });
    }
    if (!pondId || pondId === this.activePondId) {
      this.activePondId = null;
    }
  }

  onTelemetry(handler: (payload: TelemetrySocketPayload) => void): Unsubscribe {
    this.telemetryListeners.add(handler);
    return () => {
      this.telemetryListeners.delete(handler);
    };
  }

  onFeederStatus(handler: (payload: FeederStatusSocketPayload) => void): Unsubscribe {
    this.feederStatusListeners.add(handler);
    return () => {
      this.feederStatusListeners.delete(handler);
    };
  }

  onFeedingCompleted(handler: (payload: FeedingCompletedSocketPayload) => void): Unsubscribe {
    this.feedingCompletedListeners.add(handler);
    return () => {
      this.feedingCompletedListeners.delete(handler);
    };
  }

  onAlertNew(handler: (payload: AlertItem) => void): Unsubscribe {
    this.alertNewListeners.add(handler);
    return () => {
      this.alertNewListeners.delete(handler);
    };
  }

  onDeviceStatus(handler: (payload: DeviceStatusSocketPayload) => void): Unsubscribe {
    this.deviceStatusListeners.add(handler);
    return () => {
      this.deviceStatusListeners.delete(handler);
    };
  }

  onConnectionChange(handler: (connected: boolean, reason?: string) => void): Unsubscribe {
    this.connectionListeners.add(handler);
    return () => {
      this.connectionListeners.delete(handler);
    };
  }
}

export const socketService = new SocketService();
export { SocketService };
