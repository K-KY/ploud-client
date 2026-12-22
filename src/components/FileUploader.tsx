import {type ChangeEvent, type InputHTMLAttributes, useState} from 'react';
import type {FileWithId} from "../types/FileWithId.ts";
import type {UploadStatus} from "../types/UploadStatus.ts";
import styles from "../styles/FileUploader.module.css"
import {putFile, uploadWithLimit} from "../service/upload/uploadBatch.ts";
import {postFile} from "../axios/MetadataApi.ts";
import type {StorageInfo} from "../types/StorageInfo.ts";
import {useNavigate} from "react-router-dom";
import {formatFileSize} from "../service/unitFormatter.ts";

export default function FileUploader() {
    const navigate = useNavigate();
    const [files, setFiles] = useState<FileWithId[]>([]);
    const [uploading, setUploading] = useState(false);
    const [uploadStatus, setUploadStatus] = useState<Record<string, UploadStatus>>({});

    // const MAX_FILE_SIZE = 1000 * 1024 * 1024; // 10MB
    const directoryInputProps = {
        webkitdirectory: "",
        directory: "",
    } as InputHTMLAttributes<HTMLInputElement>;

    const handleFileSelect = (e: ChangeEvent<HTMLInputElement>) => {
        const selectedFiles = Array.from(e.target.files || []);
        const validFiles: FileWithId[] = [];
        const newStatus: Record<string, UploadStatus> = {};

        selectedFiles.forEach(file => {
            const fileId = `${file.name}-${file.size}-${Date.now()}`;

            // 파일 크기 검증만 수행
            // if (file.size > MAX_FILE_SIZE) {
            //     newStatus[fileId] = {
            //         status: 'error',
            //         message: `파일 크기가 10MB를 초과합니다 (${(file.size / 1024 / 1024).toFixed(2)}MB)`
            //     };
            // } else {
            //     newStatus[fileId] = {
            //         status: 'ready',
            //         message: '업로드 준비됨'
            //     };
            //     validFiles.push({file, id: fileId, preSignedUrl:"", storageKey:""});
            // }

            newStatus[fileId] = {
                status: 'ready',
                message: '업로드 준비됨'
            };
            validFiles.push({file, id: fileId, preSignedUrl: "", storageKey: ""});
        });

        setFiles(prev => [...prev, ...validFiles]);
        setUploadStatus(prev => ({...prev, ...newStatus}));
    };

    const uploadFile = async (fileWithId: FileWithId): Promise<void> => {
        setUploadStatus(prev => ({
            ...prev,
            [fileWithId.id]: {status: 'uploading', message: '업로드 중...', progress: 0}
        }));

        const eTag = await putFile(fileWithId.preSignedUrl, fileWithId.file, (percent) => {
            setUploadStatus(prev => ({
                ...prev,
                [fileWithId.id]: {
                    status: 'uploading',
                    message: `업로드 중... ${percent}%`,
                    progress: percent
                }
            }));
        });

        const file: StorageInfo = {
            originalFilename: fileWithId.file.webkitRelativePath || fileWithId.file.name,
            location: "",
            size: fileWithId.file.size,
            storageKey: fileWithId.storageKey,
            contentType: fileWithId.file.type,
            fileHash: eTag.replace(/"/g, "")
        };

        await postFile(file);
        setUploadStatus(prev => ({
            ...prev,
            [fileWithId.id]: {status: 'success', message: '업로드 완료', progress: 100}
        }));
    };

    const handleUpload = async () => {
        setUploading(true);
        const filesToUpload = files.filter(fileWithId => uploadStatus[fileWithId.id]?.status === 'ready');

        try {
            const results = await uploadWithLimit(filesToUpload, async (file) => {
                try {
                    await uploadFile(file);
                } catch (error) {
                    markUploadError(file.id, error);
                    throw error;
                }
            });

            results.forEach((result, index) => {
                if (result.status === "rejected") {
                    markUploadError(filesToUpload[index].id, result.reason);
                }
            });
        } finally {
            setUploading(false);
        }
    };

    function markUploadError(id: string, error: unknown) {
        const message = error instanceof Error ? error.message : '알 수 없는 오류';
        setUploadStatus(prev => ({
            ...prev,
            [id]: {status: 'error', message: `업로드 실패: ${message}`}
        }));
    }


    const removeFile = (id: string) => {
        setFiles(prev => prev.filter(f => f.id !== id));
        setUploadStatus(prev => {
            const newStatus = {...prev};
            delete newStatus[id];
            return newStatus;
        });
    };

    const clearAll = () => {
        setFiles([]);
        setUploadStatus({});
    };

    // ⭐️ status에 따라 styles 객체의 속성을 반환하도록 수정
    const getStatusColor = (status?: 'ready' | 'uploading' | 'success' | 'error') => {
        switch (status) {
            case 'success':
                return styles.statusSuccess;
            case 'error':
                return styles.statusError;
            case 'uploading':
                return styles.statusUploading;
            default:
                return styles.statusReady;
        }
    };

    const successCount = Object.values(uploadStatus).filter(s => s.status === 'success').length;
    const errorCount = Object.values(uploadStatus).filter(s => s.status === 'error').length;

    return (
        <div className={styles.container}>
            <button
                className={styles.backButton}
                onClick={() => navigate(-1)}
                title="뒤로가기"
            >
                <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                >
                    <path d="M19 12H5"/>
                    <path d="M12 19l-7-7 7-7"/>
                </svg>
            </button>

            <div className={styles.card}>
                <h1 className={styles.header}>파일 업로드</h1>
                <p className={styles.subtitle}>파일을 업로드 (최대 10MB)</p>

                <div className={styles.dropzone}>
                    <input
                        type="file"
                        id="fileInput"
                        multiple
                        {...directoryInputProps}
                        onChange={handleFileSelect}
                        style={{display: 'none'}}
                    />
                    <input
                        type="file"
                        id="singleFileInput"
                        multiple
                        onChange={handleFileSelect}
                        style={{display: 'none'}}
                    />

                    <div className={`${styles.f3rMb1r}`}>📁</div>

                    <div className={`${styles.flexColCenterGapSm}`}>
                        <label
                            htmlFor="fileInput"
                            className={`${styles.button} ${styles.buttonPrimary}`}
                        >
                            폴더 선택
                        </label>

                        <div className={styles.helperText}>또는</div>

                        <label
                            htmlFor="singleFileInput"
                            className={`${styles.button} ${styles.buttonSecondary}`}
                        >
                            개별 파일 선택
                        </label>
                    </div>

                    <p className={styles.helperCaption}>
                        여러 파일을 동시에 선택할 수 있습니다
                    </p>
                </div>

                {files.length > 0 && (
                    <div className={`${styles.flexColGap1r}`}>
                        <div className={styles.fileListHeader}>
                            <div>
                                <h2 className={styles.sectionTitle}>
                                    선택된 파일 ({files.length})
                                </h2>
                                {(successCount > 0 || errorCount > 0) && (
                                    <p className={styles.summaryText}>
                                        성공: {successCount} / 실패: {errorCount}
                                    </p>
                                )}
                            </div>
                            <button
                                onClick={clearAll}
                                disabled={uploading}
                                className={styles.clearButton}
                            >
                                모두 제거
                            </button>
                        </div>

                        <div className={`${styles.fileList}`}>
                            {files.map((fileWithId, i) => {
                                const status = uploadStatus[fileWithId.id];

                                return (
                                    <div key={fileWithId.id + i} className={`${styles.fileItem}`}>
                                        <div className={`${styles.fileInfo}`}>
                                            <div style={{flex: 1, minWidth: 0}}>
                                                <p className={`${styles.fileName}`}>
                                                    {fileWithId.file.name}
                                                </p>
                                                <p className={`${styles.fileSize}`}>
                                                    {formatFileSize(fileWithId.file.size)}
                                                    {status?.message && (
                                                        <span
                                                            className={getStatusColor(status.status)}
                                                            style={{marginLeft: '0.5rem'}}>
                                                            • {status.message}
                                                        </span>
                                                    )}
                                                </p>
                                                {status?.status === 'uploading' && status.progress !== undefined && (
                                                    <div className={`${styles.progressBar}`}>
                                                        <div
                                                            className={`${styles.progressFill}`}
                                                            style={{
                                                                width: `${status.progress}%`
                                                            }}
                                                        />
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {status?.status !== 'uploading' && status?.status !== 'success' && (
                                            <button
                                                onClick={() => removeFile(fileWithId.id)}
                                                className={`${styles.removeButton}`}
                                            >
                                                ✕
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        <button
                            onClick={handleUpload}
                            disabled={uploading || files.length === 0}
                            className={`${styles.uploadButton} ${uploading || files.length === 0 ? styles.uploadButtonDisabled : ""}`}
                        >
                            {uploading ? '업로드 중...' : '업로드 시작'}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
