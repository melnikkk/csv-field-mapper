export interface FileStore {
  put(key: string, data: string): Promise<void>;
  get(key: string): Promise<string>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  size(key: string): Promise<number>;
}
