import { notificationsEnabled } from '../../util/vscode';
import { position, useScrollPosition } from '../../util/viewPosition';
import { useCallback, useEffect, useState } from 'react';
import { App } from 'antd';
import { handler, loadDarkMode, applyDarkMode } from '../../util/vscode';
import { $t } from '../../i18n/i18nConfig';
import { useWindowSize } from '../../util/reactUtils';
import FileItems from './components/FileItems';
import JarInfoPanel from './components/JarInfoPanel';
import PasswordModal from './components/PasswordModal';
import Sidebar from './components/Sidebar';
import Toolbar from './components/Toolbar';
import ExtractToast, { ExtractToastMessage } from './components/ExtractToast';
import './Zip.less';
import { CompressInfo, FileInfo, JarInfo } from './zipTypes';

type PasswordAction = { label: string; run: (password?: string) => void };

const NARROW_WIDTH_BREAKPOINT = 640;

export default function Zip() {
    return (
        <App>
            <ZipViewer />
        </App>
    );
}

function ZipViewer() {
    const { message } = App.useApp();
    const saveSuccessText = $t('common.saved');
    const [currentDir, setCurrentDir] = useState('')
    const [size, setSize] = useState('')
    const [extension, setExtension] = useState('')
    const [encrypted, setEncrypted] = useState(false)
    const [archivePassword, setArchivePassword] = useState<string>()
    const [passwordAction, setPasswordAction] = useState<PasswordAction | null>(null)
    const [passwordError, setPasswordError] = useState('')
    const [tableItems, setTableItems] = useState([] as FileInfo[])
    const [info, setInfo] = useState({ files: [] } as CompressInfo)
    const [jarInfo, setJarInfo] = useState<JarInfo | null>(null)
    const [loaded, setLoaded] = useState(false)
    const [extractToast, setExtractToast] = useState<ExtractToastMessage | null>(null)
    const closeExtractToast = useCallback(() => setExtractToast(null), [])
    const [dark, setDark] = useState(loadDarkMode)
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
    const [width] = useWindowSize()
    const effectiveWidth = width || window.innerWidth
    const isNarrowWidth = effectiveWidth <= NARROW_WIDTH_BREAKPOINT
    const showSidebar = !isNarrowWidth && !sidebarCollapsed

    const toggleSidebar = useCallback(() => {
        if (isNarrowWidth) {
            return;
        }
        setSidebarCollapsed((collapsed) => !collapsed);
    }, [isNarrowWidth]);

    useScrollPosition('.zip-content', loaded && info)
    useScrollPosition('.zip-file-list', loaded && info, 'columns')
    useScrollPosition('.zip-sider-tree', loaded && info, 'tree')

    const changeFiles = (dirPath: string, archive = info) => {
        const directory = archive.folderMap?.[dirPath]
        if (!Array.isArray(directory?.children)) dirPath = ''
        setCurrentDir(dirPath)
        position().write({ directory: dirPath })
        setTableItems(dirPath ? [
            {
                name: '..',
                isDirectory: true,
                entryName: dirPath.includes('/') ? dirPath.replace(/\/[^\/]+$/, '') : null,
            },
            ...directory.children
        ] : archive.files)
    }

    const needsPassword = useCallback((entry?: FileInfo) => {
        return encrypted || Boolean(entry?.encrypted)
    }, [encrypted])

    const withPassword = useCallback((label: string, required: boolean, run: (password?: string) => void) => {
        if (required && !archivePassword) {
            setPasswordAction({ label, run })
            return
        }
        setPasswordError('')
        run(archivePassword)
    }, [archivePassword])

    const handleExtract = useCallback(() => {
        withPassword('extract the archive', encrypted, (password) => {
            handler.emit('autoExtract', password)
        })
    }, [encrypted, withPassword])

    const handleOpenPath = useCallback((entry: FileInfo) => {
        if (entry.isDirectory) {
            handler.emit('openPath', { entry, password: archivePassword })
            return
        }
        withPassword('open this file', needsPassword(entry), (password) => {
            handler.emit('openPath', { entry, password })
        })
    }, [archivePassword, needsPassword, withPassword])

    useEffect(() => {
        document.body.classList.toggle('office-dark', dark)
    }, [dark])

    const toggleDark = () => {
        setDark(prev => {
            const next = !prev
            applyDarkMode(next)
            return next
        })
    }

    handler
        .on('size', (size: string) => {
            setSize(size)
        })
        .on('extension', (extension: string) => {
            setExtension(extension)
            setEncrypted(false)
            setArchivePassword(undefined)
            if (extension !== 'jar') {
                setJarInfo(null)
            }
        })
        .on('encrypted', (value: boolean) => {
            setEncrypted(value)
        })
        .on('passwordError', () => {
            setArchivePassword(undefined)
            setPasswordError($t('compress.wrongPassword'))
        })
        .on('data', (info: CompressInfo) => {
            setInfo(info)
            setJarInfo(info.jarInfo ?? null)
            setLoaded(true)
            const saved = position().read().directory
            changeFiles(typeof saved === 'string' ? saved : '', info)
        })
        .on('openDir', changeFiles)

    useEffect(() => {
        handler
            .on('extractToast', (toast: ExtractToastMessage) => setExtractToast(notificationsEnabled() ? toast : null))
            .on('zipChange', () => handler.emit('init'))
            .on('saveDone', () => {
                if (notificationsEnabled()) message.success({
                    duration: 2,
                    content: saveSuccessText,
                });
            })
            .emit('init')
    }, [message, saveSuccessText])

    return (
        <div className="zip-viewer">
            <Toolbar
                currentDir={currentDir}
                size={size}
                extension={extension}
                dark={dark}
                onToggleDark={toggleDark}
                onExtract={handleExtract}
                showSidebar={showSidebar}
                sidebarToggleDisabled={isNarrowWidth}
                onToggleSidebar={toggleSidebar}
            />
            <div className={`zip-body${showSidebar ? '' : ' zip-body--sidebar-hidden'}`}>
                <aside className="zip-sider">
                    {extension === 'jar' && jarInfo ? (
                        <JarInfoPanel info={jarInfo} />
                    ) : null}
                    <div className="zip-sider-tree">
                        <Sidebar
                            name={info.fileName}
                            folderMap={info.folderMap}
                            rootFiles={info.files}
                            currentDir={currentDir}
                            onClickFolder={changeFiles}
                        />
                    </div>

                </aside>
                <main className="zip-content">
                    <FileItems items={tableItems} loaded={loaded} onOpenPath={handleOpenPath} />
                </main>
            </div>

            <PasswordModal
                key={passwordAction?.label ?? 'closed'}
                open={passwordAction !== null}
                action={passwordAction?.label ?? ''}
                error={passwordError}
                onCancel={() => {
                    setPasswordAction(null)
                    setPasswordError('')
                }}
                onSubmit={(password) => {
                    const trimmed = password.trim()
                    setArchivePassword(trimmed || undefined)
                    setPasswordError('')
                    const action = passwordAction
                    setPasswordAction(null)
                    action?.run(trimmed || undefined)
                }}
            />
            <ExtractToast toast={extractToast} onClose={closeExtractToast} />

        </div>
    )
}
