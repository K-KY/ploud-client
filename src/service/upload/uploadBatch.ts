import {getPresignedUrl} from "../../axios/StorageApi.ts";
import type {FileWithId} from "../../types/FileWithId.ts";
import type {UploadTask} from "../../types/UploadTask.ts";

//최대 개수
export const UPLOAD_CONCURRENCY = 100;

const pending: UploadTask[] = [];
let activeCount = 0;
let scheduled = false;

export function uploadWithLimit(
    files: FileWithId[],
    uploadFile: (file: FileWithId) => Promise<void>,
): Promise<PromiseSettledResult<void>[]> {
    const results = files.map((file) => new Promise<PromiseSettledResult<void>>((resolve) => {
        pending.push({file, uploadFile, resolve});
    }));
    scheduleUploads();
    return Promise.all(results);
}

function scheduleUploads() {
    if (scheduled || pending.length === 0 || activeCount >= UPLOAD_CONCURRENCY) {
        return;
    }
    scheduled = true;
    queueMicrotask(() => {
        scheduled = false;
        const tasks = pending.splice(0, UPLOAD_CONCURRENCY - activeCount);
        if (tasks.length === 0) {
            return;
        }

        // Reserve slots before requesting URLs, then release each slot independently.
        activeCount += tasks.length;
        const urls = getPresignedUrl(tasks.map((task) => task.file));
        for (const task of tasks) {
            void runUpload(task, urls);
        }
    });
}

async function runUpload(task: UploadTask, urls: ReturnType<typeof getPresignedUrl>) {
    try {
        const issued = await urls;
        const url = issued.find((item: {fileId: string}) => item.fileId === task.file.id);
        const preSignedUrl = url?.preSignedUrl || url?.url;
        if (!preSignedUrl || !url?.storageKey) {
            throw new Error("업로드 URL 발급 실패");
        }
        await task.uploadFile({...task.file, preSignedUrl, storageKey: url.storageKey});
        task.resolve({status: "fulfilled", value: undefined});
    } catch (reason) {
        task.resolve({status: "rejected", reason});
    } finally {
        activeCount--;
        scheduleUploads();
    }
}

export function putFile(preSignedUrl: string, file: File, onProgress?: (percent: number) => void): Promise<string> {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", preSignedUrl);
        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
                onProgress?.(Math.round((event.loaded / event.total) * 100));
            }
        };
        xhr.onload = () => {
            if (xhr.status < 200 || xhr.status >= 300) {
                reject(new Error(xhr.responseText || "업로드 실패"));
                return;
            }
            const eTag = xhr.getResponseHeader("ETag");
            if (!eTag) {
                reject(new Error("업로드 응답에 ETag가 없습니다."));
                return;
            }
            resolve(eTag);
        };
        xhr.onerror = () => reject(new Error("네트워크 오류가 발생했습니다."));
        xhr.onabort = () => reject(new Error("업로드가 취소되었습니다."));
        xhr.ontimeout = () => reject(new Error("업로드 시간이 초과되었습니다."));
        xhr.send(file);
    });
}
