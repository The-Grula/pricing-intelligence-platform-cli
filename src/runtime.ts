export interface Runtime {
  env: Record<string, string | undefined>;
  readStdin: () => Promise<Buffer>;
  isStdinInteractive: boolean;
  writeOutput: (text: string | Buffer) => void;
  writeError: (text: string) => void;
  sleep: (milliseconds: number) => Promise<void>;
}
