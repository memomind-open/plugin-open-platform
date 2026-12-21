export type BridgeErrorCode =
  | 'INVALID_REQUEST' | 'PAYLOAD_TOO_LARGE' | 'UNAUTHORIZED' | 'PERMISSION_DENIED'
  | 'FILE_NOT_FOUND' | 'SYSTEM_PERMISSION_DENIED' | 'LOCATION_SERVICE_DISABLED' | 'POSITION_UNAVAILABLE'
  | 'STALE_RUNTIME' | 'METHOD_NOT_FOUND' | 'RATE_LIMITED' | 'BUSY' | 'QUOTA_EXCEEDED'
  | 'AUDIO_BUSY' | 'NO_AUDIO' | 'BUFFER_OVERFLOW'
  | 'RESOURCE_LIMIT_EXCEEDED' | 'NETWORK_BLOCKED' | 'HANDSHAKE_FAILED'
  | 'CONNECT_TIMEOUT' | 'CONNECTION_CLOSED'
  | 'TIMEOUT' | 'DEVICE_DISCONNECTED' | 'CAPABILITY_UNAVAILABLE'
  | 'RUNTIME_CLOSED' | 'RUNTIME_REPLACED' | 'INTERNAL_ERROR';

export interface BridgeTransport {
  waitForBootstrap(): Promise<{ sessionToken: string; runtimeGeneration: number }>;
  currentBootstrap?(): { sessionToken: string; runtimeGeneration: number } | undefined;
  subscribeBootstrap?(listener: (bootstrap: { sessionToken: string; runtimeGeneration: number }) => void): () => void;
  send(request: Record<string, unknown>): Promise<unknown>;
  subscribe(listener: (event: PluginEvent) => void): () => void;
  close?(): void;
}

export interface PluginEvent {
  name: string;
  data: Record<string, unknown>;
  runtimeGeneration: number;
  subscriptionIds?: string[];
}

export interface TextOptions {
  id: number; x: number; y: number; width: number; height: number;
  border: number; radius: number; text: string;
}

export interface ImageOptions {
  x: number; y: number; width: number; height: number; stride: number;
  dataBase64: string;
}

export interface PluginMessageResult { sent: boolean; channel: number; payloadBytes: number; }
export interface PluginMessage { channel: number; data: Uint8Array; }

export interface NetworkWebSocketProfile {
  schemes: ['wss'];
  maxConnections: number;
  maxSendBytes: number;
  maxReceiveBytes: number;
  maxHeaderCount: number;
  binaryEncoding: 'base64';
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
}

export interface RuntimeCapabilities extends Record<string, unknown> {
  methods: string[];
  networkWebSocket?: NetworkWebSocketProfile;
}

export interface NetworkWebSocketOptions {
  headers?: Record<string, string>;
  protocols?: string[];
  timeoutMs?: number;
}

export interface NetworkWebSocketEventMap {
  open: Event;
  message: Event & { data: string | ArrayBuffer | Blob };
  error: Event & { code: BridgeErrorCode; message: string; httpStatus?: number };
  close: Event & { code: number; reason: string; wasClean: boolean };
}

export interface NetworkWebSocket extends EventTarget {
  readonly CONNECTING: 0;
  readonly OPEN: 1;
  readonly CLOSING: 2;
  readonly CLOSED: 3;
  readonly readyState: 0 | 1 | 2 | 3;
  readonly protocol: string;
  readonly url: string;
  binaryType: 'blob' | 'arraybuffer';
  onopen: ((this: NetworkWebSocket, event: Event) => void) | null;
  onmessage: ((this: NetworkWebSocket, event: NetworkWebSocketEventMap['message']) => void) | null;
  onerror: ((this: NetworkWebSocket, event: NetworkWebSocketEventMap['error']) => void) | null;
  onclose: ((this: NetworkWebSocket, event: NetworkWebSocketEventMap['close']) => void) | null;
  addEventListener<K extends keyof NetworkWebSocketEventMap>(type: K,
    listener: (this: NetworkWebSocket, event: NetworkWebSocketEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions): void;
  removeEventListener<K extends keyof NetworkWebSocketEventMap>(type: K,
    listener: (this: NetworkWebSocket, event: NetworkWebSocketEventMap[K]) => void,
    options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions): void;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

export interface UserFile {
  fileId: string;
  name: string;
  size: number;
  importedAt: string;
  extension?: string;
}

export interface FileReadOptions {
  offset?: number;
  length?: number;
  signal?: AbortSignal;
}

export interface FileReadStream {
  fileId: string;
  size: number;
  offset: number;
  length: number;
  stream: ReadableStream<Uint8Array>;
}

export interface FileUsage {
  fileCount: number;
  totalBytes: number;
  maxTotalBytes: number;
}

export type AudioPickupMode =
  | 'unchanged' | 'frontFixed' | 'meetingAuto' | 'nonWearerFocus'
  | 'frontBalanced' | 'frontFocus';
export type AudioCaptureProfile = 'interactive' | 'balanced' | 'reliable' | 'custom';
export type AudioOverflowStrategy = 'drop-oldest' | 'drop-newest' | 'error';

export interface AudioCaptureCommonOptions {
  pickupMode?: AudioPickupMode;
  noiseReduction?: boolean;
  codec?: 'opus';
  sampleRate?: 16000;
  channels?: 1;
  signal?: AbortSignal;
}

export interface AudioCaptureOptions extends AudioCaptureCommonOptions {
  profile?: AudioCaptureProfile;
  chunkDurationMs?: number;
  maxQueueMs?: number;
  overflowStrategy?: AudioOverflowStrategy;
  maxDurationMs?: number | null;
}

export interface AudioRecordingOptions extends AudioCaptureCommonOptions {
  /** Synchronous observer called after each collected audio chunk. */
  onProgress?: (progress: Readonly<AudioRecordingProgress>) => void;
  /** Synchronous observer called when the audio stream ends normally. */
  onEnded?: () => void;
  maxDurationMs?: number;
}

export interface ResolvedAudioCaptureOptions {
  profile: AudioCaptureProfile;
  chunkDurationMs: number;
  maxQueueMs: number;
  overflowStrategy: AudioOverflowStrategy;
  pickupMode: AudioPickupMode;
  noiseReduction: boolean;
  codec: 'opus';
  sampleRate: 16000;
  channels: 1;
  maxDurationMs: number | null;
}

export interface AudioChunk {
  sessionId: string;
  sequence: number;
  timestampUs: number;
  durationMs: number;
  frameCount: number;
  frameLengths: number[];
  droppedFrameCount: number;
  discontinuity: boolean;
  queueLatencyMs: number;
  data: Uint8Array;
}

export interface AudioCaptureStopResult {
  sessionId: string;
  durationMs: number;
  frameCount: number;
  opusBytes: number;
  deliveredFrameCount: number;
  droppedFrameCount: number;
}

export interface AudioRecordingResult extends AudioCaptureStopResult {
  data: Uint8Array;
  frameLengths: number[];
}

export interface AudioRecordingProgress {
  /** Collected audio duration, at 20 ms per Opus frame. */
  durationMs: number;
  frameCount: number;
  opusBytes: number;
}

export interface AudioRecordingSession {
  sessionId: string;
  resolvedOptions: ResolvedAudioCaptureOptions;
  stop(): Promise<AudioRecordingResult>;
}

export interface AudioCaptureSession {
  sessionId: string;
  resolvedOptions: ResolvedAudioCaptureOptions;
  stream: ReadableStream<AudioChunk>;
  stop(): Promise<AudioCaptureStopResult>;
}

export interface AudioCaptureState {
  state: 'starting' | 'capturing' | 'stopping' | 'stopped' | 'error';
  sessionId: string;
  result?: AudioCaptureStopResult;
  errorCode?: BridgeErrorCode;
  message?: string;
}

export interface FrameBeginOptions {
  frameId: number;
  tileCount: number;
}

export interface FrameImageOptions extends ImageOptions {
  frameId: number;
  tileIndex: number;
  decodedSize: number;
}

export class GMPluginError extends Error {
  code: BridgeErrorCode;
}

export function opusRecordingToOgg(recording: AudioRecordingResult): Blob;

export class ParentFrameTransport implements BridgeTransport {
  constructor(options?: { windowObject?: Window; timeoutMs?: number; parentOrigin?: string });
  waitForBootstrap(): Promise<{ sessionToken: string; runtimeGeneration: number }>;
  currentBootstrap(): { sessionToken: string; runtimeGeneration: number } | undefined;
  subscribeBootstrap(listener: (bootstrap: { sessionToken: string; runtimeGeneration: number }) => void): () => void;
  send(request: Record<string, unknown>): Promise<unknown>;
  subscribe(listener: (event: PluginEvent) => void): () => void;
  close(): void;
}

export class AppWebViewTransport implements BridgeTransport {
  constructor(options?: { globalObject?: typeof globalThis; timeoutMs?: number });
  waitForBootstrap(): Promise<{ sessionToken: string; runtimeGeneration: number }>;
  currentBootstrap(): { sessionToken: string; runtimeGeneration: number } | undefined;
  subscribeBootstrap(listener: (bootstrap: { sessionToken: string; runtimeGeneration: number }) => void): () => void;
  send(request: Record<string, unknown>): Promise<unknown>;
  subscribe(listener: (event: PluginEvent) => void): () => void;
  close(): void;
}

export function createGMPlugin(options?: {
  transport?: BridgeTransport;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): {
  ready(): Promise<unknown>;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(eventName: string, listener: (data: Record<string, unknown>, event: PluginEvent) => void): () => void;
  runtime: Record<string, (...args: never[]) => Promise<unknown>> & {
    getCapabilities(): Promise<RuntimeCapabilities>;
  };
  network: {
    isWebSocketSupported(): Promise<boolean>;
    createWebSocket(url: string | URL, options?: NetworkWebSocketOptions): NetworkWebSocket;
  };
  storage: Record<string, (...args: any[]) => Promise<unknown>>;
  files: {
    pick(options?: { extensions?: string[]; allowMultiple?: boolean }): Promise<{ files: UserFile[] }>;
    list(): Promise<{ files: UserFile[] }>;
    stat(fileId: string): Promise<{ file: UserFile }>;
    openRead(fileId: string, options?: FileReadOptions): Promise<FileReadStream>;
    getUsage(): Promise<FileUsage>;
    delete(fileId: string): Promise<{ deleted: boolean }>;
  };
  display: Record<string, (...args: any[]) => Promise<unknown>>;
  device: Record<string, (...args: any[]) => Promise<unknown> | (() => void)>;
  plugin: {
    sendMessage(channel: number, data: Uint8Array): Promise<PluginMessageResult>;
    onMessage(listener: (message: PluginMessage, event: PluginEvent) => void): () => void;
  };
  audio: {
    openCapture(options?: AudioCaptureOptions): Promise<AudioCaptureSession>;
    openRecording(options?: AudioRecordingOptions): Promise<AudioRecordingSession>;
    stopCapture(sessionId: string): Promise<AudioCaptureStopResult>;
    onCaptureState(listener: (state: AudioCaptureState, event: PluginEvent) => void): () => void;
  };
  location: {
    getCurrentPosition(options?: {timeoutMs?: number}): Promise<PluginPosition>;
    watchPosition(options?: {timeoutMs?: number}): Promise<{watchId: string}>;
    clearWatch(watchId: string): Promise<{released: true}>;
    onPosition(listener: (position: PluginPosition & {watchId: string}, event: PluginEvent) => void): () => void;
    onError(listener: (data: {watchId: string; error: {code: string; message: string}}, event: PluginEvent) => void): () => void;
  };
  close(): void;
};
export interface PluginPosition {
  latitude: number; longitude: number; accuracy: number; timestamp: number;
  coordinateSystem: 'WGS84'; precision: 'precise' | 'reduced' | 'unknown';
}
