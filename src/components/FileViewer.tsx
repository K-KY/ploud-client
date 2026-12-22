import React, {useEffect, useState} from "react";
import {
    getDirs,
    getFiles,
    getDirHierarchy,
    getDownloadUrl,
    getDirDownloadUrl,
    deleteDirs,
    renameDir as renameDirApi,
    moveDir,
    deleteFiles,
    renameFile as renameFileApi,
    moveFiles
} from "../axios/StorageApi.ts";
import {BorderLayout} from "./BoarderLayout.tsx";
import type {FileInfo} from "../types/FileInfo.ts";
import type {DirectoryInfo} from "../types/DirectoryInfo.ts";
import styles from "../styles/FileViewer.module.css"
import {DirIcon} from "./DirIcon.tsx";
import {FileIcon} from "./FileIcon.tsx";
import {ActionMenu} from "./ActionMenu.tsx";
import {useNavigate, useParams} from "react-router-dom";
import {useDirTreeStore} from "../service/dir/DirTreeStore.ts";
import {extractDroppedFiles, uploadDroppedFiles} from "../service/upload/uploadDroppedFiles.ts";
import type {ActionMenuItem} from "../types/ActionMenuTypes.ts";
import type {FileViewerProps, InternalDragPayload, ShareSubject} from "../types/FileViewerTypes.ts";
import {formatFileSize} from "../service/unitFormatter.ts";

const ROOT_DIR_SEQ = 0;
const INTERNAL_DRAG_MIME = "application/x-ploud-item";

const FileViewer: React.FC<FileViewerProps> = ({searchResult, searchKeyword, onClearSearch}) => {
    const [dirs, setDirs] = useState<DirectoryInfo[]>([]);
    const [files, setFiles] = useState<FileInfo[]>([]);
    const [dragOverTargetSeq, setDragOverTargetSeq] = useState<number | null | undefined>(undefined);
    const [isExternalDragOver, setIsExternalDragOver] = useState(false);
    const [shareSubject, setShareSubject] = useState<ShareSubject | null>(null);
    const [shareEmail, setShareEmail] = useState("");
    const [shareUsers, setShareUsers] = useState<string[]>([]);
    const [shareEmailError, setShareEmailError] = useState("");
    const [allowLinkAccess, setAllowLinkAccess] = useState(false);
    const [linkCopied, setLinkCopied] = useState(false);
    const params = useParams<{ dir?: string;  }>();
    const parsedDirSeq = Number(params.dir ?? ROOT_DIR_SEQ);
    const currentDirSeq = Number.isNaN(parsedDirSeq) ? ROOT_DIR_SEQ : parsedDirSeq;
    const navigate = useNavigate();
    //탐색 트리
    const registerChildren = useDirTreeStore((state) => state.registerChildren);
    //현재 경로
    const hydrateHierarchy = useDirTreeStore((state) => state.hydrateHierarchy);
    //트리 초기화 함수
    const clearCurrent = useDirTreeStore((state) => state.clearCurrent);
    //현재 경로
    const currentPath = useDirTreeStore((state) => state.currentPath);
    const tree = useDirTreeStore((state) => state.tree);
    const visibleDirs = searchResult?.dirs ?? dirs;
    const visibleFiles = searchResult?.files ?? files;
    const isSearchMode = searchResult != null;
    const canGoParent = !isSearchMode
        && currentDirSeq !== ROOT_DIR_SEQ
        && currentPath.length > 1
        && currentPath[currentPath.length - 1] === currentDirSeq;

    useEffect(() => {
        async function load() {
            await refreshCurrentDir();

            const hierarchyRes = currentDirSeq === ROOT_DIR_SEQ ? null : await getDirHierarchy(currentDirSeq);
            if (hierarchyRes) {
                //경로 등록
                hydrateHierarchy(hierarchyRes);
            } else {
                //만약 없으면 루트
                clearCurrent();
            }
        }

        load();
    }, [
        currentDirSeq,
        clearCurrent,
        hydrateHierarchy,
        registerChildren,
    ]);

    // 이동이나 업로드 후 현재 디렉토리 목록을 다시 조회
    async function refreshCurrentDir() {
        const [dirRes, fileRes] = await Promise.all([
            getDirs(currentDirSeq),
            getFiles({
                dirSeq: currentDirSeq,
            }),
        ]);

        setDirs(dirRes.dirs);
        registerChildren(currentDirSeq === ROOT_DIR_SEQ ? null : currentDirSeq, dirRes.dirs);
        setFiles(fileRes);
    }

    function changeDir(dir: DirectoryInfo) {
        onClearSearch?.();
        navigate(
            `/${dir.dirSeq}`,
            { replace: false }
        );
    }

    async function gotoParent() {
        onClearSearch?.();
        const parentSeq = currentPath.length > 1 ? currentPath[currentPath.length - 2] : ROOT_DIR_SEQ;

        if (!parentSeq || parentSeq === ROOT_DIR_SEQ) {
            navigate("/");
            return;
        }

        navigate(
            `/${parentSeq}`,
            { replace: false }
        );
    }

    // 디렉토리 행을 앱 내부 드래그 데이터로 변환
    function handleDirDragStart(event: React.DragEvent, dir: DirectoryInfo) {
        console.log("directoryDrag", dir)
        const payload: InternalDragPayload = {
            kind: "directory",
            dirSeq: dir.dirSeq,
            parentSeq: dir.parentSeq ?? null,
            dirName: dir.dirName,
        };

        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(INTERNAL_DRAG_MIME, JSON.stringify(payload));
    }

    // 파일 행을 앱 내부 드래그 데이터로 변환
    function handleFileDragStart(event: React.DragEvent, file: FileInfo) {
        const payload: InternalDragPayload = {
            kind: "file",
            fileSeq: file.fileSeq,
        };

        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(INTERNAL_DRAG_MIME, JSON.stringify(payload));
    }

    // 앱 내부 항목이 드랍 가능한 행 위에 있는지 표시
    function handleInternalDragOver(event: React.DragEvent, targetSeq: number | null) {
        if (!isInternalDrag(event)) {
            return;
        }

        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDragOverTargetSeq(targetSeq);
    }

    // 앱 내부 항목을 특정 디렉토리로 이동
    async function handleDropToDir(event: React.DragEvent, targetSeq: number) {
        if (!isInternalDrag(event)) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        setDragOverTargetSeq(undefined);

        const payload = getInternalDragPayload(event);

        if (!payload) {
            return;
        }

        await moveInternalItem(payload, targetSeq);
    }

    // 앱 내부 항목을 상위 디렉토리로 이동
    async function handleDropToParent(event: React.DragEvent) {
        if (!isInternalDrag(event)) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        setDragOverTargetSeq(undefined);

        const payload = getInternalDragPayload(event);

        if (!payload) {
            return;
        }

        await moveInternalItem(payload, getParentDropTargetSeq());
    }

    // 드래그 payload 종류에 따라 파일 또는 디렉토리 이동 API 호출
    async function moveInternalItem(payload: InternalDragPayload, targetSeq: number | null) {
        if (payload.kind === "file") {
            await moveFiles({
                targetDirSeq: targetSeq,
                files: [{fileSeq: payload.fileSeq}],
            });

            await refreshCurrentDir();
            return;
        }

        if (payload.dirSeq === targetSeq || payload.parentSeq === targetSeq || isDescendantTarget(payload.dirSeq, targetSeq)) {
            return;
        }

        await moveDir({
            dirSeq: payload.dirSeq,
            targetSeq,
        });

        useDirTreeStore.getState().repairRegistrySingle(payload.dirSeq, targetSeq);
        await refreshCurrentDir();
    }

    // 현재 경로 기준 상위 드랍 대상 디렉토리 계산
    function getParentDropTargetSeq() {
        return currentPath.length > 1 ? currentPath[currentPath.length - 2] : null;
    }

    // 디렉토리를 자기 하위로 옮기는 순환 이동 방지
    function isDescendantTarget(dirSeq: number, targetSeq: number | null) {
        let current = targetSeq;
        const visited = new Set<number>();

        while (current != null && !visited.has(current)) {
            if (current === dirSeq) {
                return true;
            }

            visited.add(current);
            current = tree[current]?.parentDirSeq ?? null;
        }

        return false;
    }

    // 앱 내부 드래그인지 확인
    function isInternalDrag(event: React.DragEvent) {
        return Array.from(event.dataTransfer.types).includes(INTERNAL_DRAG_MIME);
    }

    // dataTransfer에 저장한 앱 내부 payload 파싱
    function getInternalDragPayload(event: React.DragEvent): InternalDragPayload | null {
        const raw = event.dataTransfer.getData(INTERNAL_DRAG_MIME);

        if (!raw) {
            return null;
        }

        try {
            return JSON.parse(raw) as InternalDragPayload;
        } catch (error) {
            console.error("invalid drag payload", error);
            return null;
        }
    }

    // 사용자의 컴퓨터에서 들어온 파일 드래그인지 확인
    function isExternalFileDrag(event: React.DragEvent) {
        return Array.from(event.dataTransfer.types).includes("Files");
    }

    // 외부 파일 드래그가 뷰어 위에 올라왔을 때 업로드 드랍 상태 표시
    function handleViewerDragOver(event: React.DragEvent) {
        if (!isExternalFileDrag(event)) {
            return;
        }

        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setIsExternalDragOver(true);
    }

    // 외부 파일 또는 디렉토리를 현재 위치에 업로드
    async function handleViewerDrop(event: React.DragEvent) {
        if (!isExternalFileDrag(event)) {
            return;
        }

        event.preventDefault();
        setIsExternalDragOver(false);

        const droppedFiles = await extractDroppedFiles(event.dataTransfer);

        if (droppedFiles.length === 0) {
            return;
        }

        try {
            await uploadDroppedFiles(droppedFiles, {
                locationPrefix: buildCurrentLocation(),
            });
        } catch (error) {
            window.alert(error instanceof Error ? error.message : "업로드 실패");
        } finally {
            await refreshCurrentDir();
        }
    }

    // 현재 경로 이름을 업로드 메타데이터 location 값으로 변환
    function buildCurrentLocation() {
        return currentPath
            .map((dirSeq) => tree[dirSeq]?.dirName)
            .filter((dirName): dirName is string => Boolean(dirName))
            .join("/");
    }

    function getDirMenus(dir: DirectoryInfo): ActionMenuItem[] {
        return [
            {
                key: 'download',
                label: '다운로드',
                icon: <DirIcon/>,
                onClick: () => downloadDir(dir),
            },
            {
                key: 'share',
                label: '디렉토리 공유',
                icon: <DirIcon/>,
                onClick: () => shareDir(dir),
            },
            {
                key: 'rename',
                label: '이름 변경',
                icon: <DirIcon/>,
                onClick: () => renameDir(dir),
            },
            {
                key: 'delete',
                label: '삭제',
                icon: <DirIcon/>,
                danger: true,
                onClick: () => deleteDir(dir),
            },
        ];
    }

    function getFileMenus(file: FileInfo): ActionMenuItem[] {
        return [
            {
                key: 'download',
                label: '다운로드',
                icon: <FileIcon/>,
                onClick: () => downloadFile(file),
            },
            {
                key: 'share',
                label: '파일 공유',
                icon: <FileIcon/>,
                onClick: () => shareFile(file),
            },
            {
                key: 'rename',
                label: '이름 변경',
                icon: <FileIcon/>,
                onClick: () => renameFile(file),
            },
            {
                key: 'delete',
                label: '삭제',
                icon: <FileIcon/>,
                danger: true,
                onClick: () => deleteFile(file),
            },
        ];
    }

    async function downloadFile(file: FileInfo) {
        const downloadUrl = await getDownloadUrl(file);
        const a = document.createElement('a');
        a.href = downloadUrl.preSignedUrl;
        a.download = file.title;
        a.click();
    }

    function shareFile(file: FileInfo) {
        openShareModal({
            kind: "file",
            seq: file.fileSeq,
            name: file.title,
        });
    }

    async function renameFile(file: FileInfo) {
        const nextName = window.prompt("변경할 파일 이름을 입력하세요.", file.title);

        if (!nextName || nextName.trim() === "" || nextName === file.title) {
            return;
        }

        await renameFileApi({
            fileSeq: file.fileSeq,
            title: nextName.trim(),
        });
        await refreshCurrentDir();
    }

    async function deleteFile(file: FileInfo) {
        const ok = window.confirm(`'${file.title}' 파일을 삭제할까요?`);

        if (!ok) {
            return;
        }

        await deleteFiles(file.fileSeq);
        await refreshCurrentDir();
    }

    function downloadDir(dir: DirectoryInfo) {
        getDirDownloadUrl(dir);

    }

    function shareDir(dir: DirectoryInfo) {
        openShareModal({
            kind: "directory",
            seq: dir.dirSeq,
            name: dir.dirName,
        });
    }

    function openShareModal(subject: ShareSubject) {
        setShareSubject(subject);
        setShareEmail("");
        setShareUsers([]);
        setShareEmailError("");
        setAllowLinkAccess(false);
        setLinkCopied(false);
    }

    function closeShareModal() {
        setShareSubject(null);
    }

    function addShareUser() {
        const email = shareEmail.trim().toLowerCase();

        if (!email) {
            setShareEmailError("이메일을 입력하세요.");
            return;
        }

        if (!isValidEmail(email)) {
            setShareEmailError("올바른 이메일 형식이 아닙니다.");
            return;
        }

        if (shareUsers.includes(email)) {
            setShareEmailError("이미 추가된 사용자입니다.");
            return;
        }

        setShareUsers((prev) => [...prev, email]);
        setShareEmail("");
        setShareEmailError("");
    }

    function removeShareUser(email: string) {
        setShareUsers((prev) => prev.filter((userEmail) => userEmail !== email));
    }

    async function copyShareLink() {
        if (!shareSubject) {
            return;
        }

        const shareUrl = `${window.location.origin}/share/${shareSubject.kind}/${shareSubject.seq}`;
        await navigator.clipboard.writeText(shareUrl);
        setLinkCopied(true);
    }

    function isValidEmail(email: string) {
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    }

    async function renameDir(dir: DirectoryInfo) {
        const nextName = window.prompt("변경할 디렉토리 이름을 입력하세요.", dir.dirName);

        if (!nextName || nextName.trim() === "" || nextName === dir.dirName) {
            return;
        }

        await renameDirApi({
            dirSeq: dir.dirSeq,
            dirName: nextName.trim(),
        });
        await refreshCurrentDir();
    }

    async function deleteDir(dir: DirectoryInfo) {
        const ok = window.confirm(`'${dir.dirName}' 디렉토리를 삭제할까요?`);

        if (!ok) {
            return;
        }

        await deleteDirs({dirSeq: dir.dirSeq});
        await refreshCurrentDir();
    }
    return (
        <div
            className={`${styles.fileListContainer} ${isExternalDragOver ? styles.externalDragOver : ""}`}
            onDragOver={handleViewerDragOver}
            onDragLeave={() => setIsExternalDragOver(false)}
            onDrop={handleViewerDrop}
        >
            <div className={styles.viewerShell}>
                <div className={styles.viewerHeader}>
                    <div className={styles.headerName}>이름</div>
                    <div className={styles.headerMeta}>정보</div>
                </div>
                {isSearchMode ? (
                    <div className={styles.searchResultBanner}>
                        <span>'{searchKeyword}' 검색 결과</span>
                        <button type="button" onClick={onClearSearch}>현재 위치 보기</button>
                    </div>
                ) : null}
                <div className={`${styles.fileList}`}>
                    {canGoParent ? (
                        <a
                            className={`${styles.item} ${dragOverTargetSeq === getParentDropTargetSeq() ? styles.dropTarget : ""}`}
                            onClick={() => gotoParent()}
                            onDragOver={(event) => handleInternalDragOver(event, getParentDropTargetSeq())}
                            onDragLeave={() => setDragOverTargetSeq(undefined)}
                            onDrop={handleDropToParent}
                        >
                            <BorderLayout cursor={"pointer"} className={styles.row}>
                                <div className={styles.primaryCell}>
                                    <div className={styles.iconWrap}>
                                        <DirIcon>..</DirIcon>
                                    </div>
                                    <div className={styles.fileName}>상위 폴더</div>
                                </div>
                                <div className={styles.metaCell}>이전 위치로 이동</div>
                            </BorderLayout>
                        </a>
                    ) : null}

                    {visibleDirs.map((dir) => (
                        <a
                            className={`${styles.item} ${dragOverTargetSeq === dir.dirSeq ? styles.dropTarget : ""}`}
                            draggable
                            onDragStart={(event) => handleDirDragStart(event, dir)}
                            onDragOver={(event) => handleInternalDragOver(event, dir.dirSeq)}
                            onDragLeave={() => setDragOverTargetSeq(undefined)}
                            onDrop={(event) => handleDropToDir(event, dir.dirSeq)}
                            onClick={() => changeDir(dir)}
                            key={dir.dirSeq + dir.dirName}
                        >
                            <BorderLayout cursor={"pointer"} className={styles.row}>
                                <div className={styles.primaryCell}>
                                    <div className={styles.iconWrap}>
                                        <DirIcon/>
                                    </div>
                                    <div className={styles.fileName}>{dir.dirName}</div>
                                </div>
                                <div className={styles.metaCell}>폴더</div>
                                <ActionMenu items={getDirMenus(dir)}/>
                            </BorderLayout>
                        </a>
                    ))}

                    {visibleFiles.map((file) => (
                        <a
                            className={`${styles.item}`}
                            draggable
                            onDragStart={(event) => handleFileDragStart(event, file)}
                            key={file.storageKey + file.fileSeq}
                        >
                            <BorderLayout cursor={"pointer"} className={styles.row}>
                                <div className={styles.primaryCell}>
                                    <div className={styles.iconWrap}>
                                        <FileIcon/>
                                    </div>
                                    <div className={styles.fileName}>{file.title}</div>
                                </div>
                                <div className={styles.metaCell}>{formatFileSize(file.size)}</div>
                                <ActionMenu items={getFileMenus(file)}/>
                            </BorderLayout>
                        </a>
                    ))}
                    {visibleDirs.length === 0 && visibleFiles.length === 0 ? (
                        <div className={styles.emptyState}>
                            {isSearchMode ? "검색 결과가 없습니다" : "현재 위치에 파일이나 폴더가 없습니다"}
                        </div>
                    ) : null}
                </div>
            </div>
            {shareSubject ? (
                <div className={styles.modalOverlay} onClick={closeShareModal}>
                    <div className={styles.shareModal} onClick={(event) => event.stopPropagation()}>
                        <div className={styles.shareHeader}>
                            <div>
                                <div className={styles.shareTitle}>공유</div>
                                <div className={styles.shareSubtitle}>{shareSubject.name}</div>
                            </div>
                            <button type="button" className={styles.modalCloseButton} onClick={closeShareModal}>
                                ×
                            </button>
                        </div>

                        <div className={styles.shareSection}>
                            <label className={styles.shareLabel} htmlFor="share-user-email">
                                액세스 가능한 사용자
                            </label>
                            <div className={styles.shareInputRow}>
                                <input
                                    id="share-user-email"
                                    className={styles.shareInput}
                                    type="email"
                                    value={shareEmail}
                                    placeholder="이메일 주소 입력"
                                    onChange={(event) => {
                                        setShareEmail(event.target.value);
                                        setShareEmailError("");
                                    }}
                                    onKeyDown={(event) => {
                                        if (event.key === "Enter") {
                                            event.preventDefault();
                                            addShareUser();
                                        }
                                    }}
                                />
                                <button type="button" className={styles.shareAddButton} onClick={addShareUser}>
                                    추가
                                </button>
                            </div>
                            {shareEmailError ? (
                                <div className={styles.shareInputError}>{shareEmailError}</div>
                            ) : null}

                            <div className={styles.shareUserList}>
                                {shareUsers.length === 0 ? (
                                    <div className={styles.shareEmpty}>추가된 사용자가 없습니다</div>
                                ) : (
                                    shareUsers.map((email) => (
                                        <div className={styles.shareUserChip} key={email}>
                                            <span>{email}</span>
                                            <button type="button" onClick={() => removeShareUser(email)}>
                                                ×
                                            </button>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>

                        <div className={styles.shareSection}>
                            <label className={styles.linkAccessRow}>
                                <input
                                    type="checkbox"
                                    checked={allowLinkAccess}
                                    onChange={(event) => setAllowLinkAccess(event.target.checked)}
                                />
                                <span>링크가 있는 모든 사용자 허용</span>
                            </label>
                        </div>

                        <div className={styles.shareFooter}>
                            <button type="button" className={styles.copyLinkButton} onClick={copyShareLink}>
                                {linkCopied ? "복사됨" : "링크 복사"}
                            </button>
                            <button type="button" className={styles.shareDoneButton} onClick={closeShareModal}>
                                완료
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </div>
    )
}

export {FileViewer}
