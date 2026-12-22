import type {FileWithId} from "./FileWithId.ts";

export interface UploadTask {
    file: FileWithId;
    uploadFile: (file: FileWithId) => Promise<void>;
    resolve: (result: PromiseSettledResult<void>) => void;
}
