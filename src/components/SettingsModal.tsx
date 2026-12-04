import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Bars3Icon, ChevronDownIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import { usePrompt } from '../context/usePrompt';
import { useLanguage } from '../i18n/LanguageContext';
import type { FolderItem, WordItem, TemplateItem, TemplateOption, PromptFavorite, CardItem } from '../types';
import { initialData } from '../data/initialData';
import { COMFY_PRESET_STORAGE_KEY, COMFY_PRESET_UPDATE_EVENT, DEFAULT_COMFY_PRESET_CONFIG, readComfyPresetConfig, writeComfyPresetConfig, type ComfyPresetConfig, type ComfyQualityPreset } from '../constants/comfyPresets';


const UI_STORAGE_KEY = 'promptgen:ui';
const TEMPLATE_FOLDER_KEY = 'promptgen:template-folders';
type UiSettings = {
    nsfwConfirmSkip?: boolean;
    stepperDisplay?: 'inside' | 'above';
    combinedCopyEnabled?: boolean;
    showRootInPaths?: boolean;
    showItemFolderPath?: boolean;
    comfyExportEnabled?: boolean;
};

const readUiSettings = (): UiSettings => {
    try {
        if (typeof window === 'undefined') return {};
        const stored = localStorage.getItem(UI_STORAGE_KEY);
        if (!stored) return {};
        const parsed = JSON.parse(stored) as UiSettings;
        const showFolderPath = parsed.showItemFolderPath ?? parsed.showRootInPaths ?? false;
        return {
            ...parsed,
            showItemFolderPath: showFolderPath,
            showRootInPaths: showFolderPath
        };
    } catch (e) {
        console.warn('Failed to load UI settings.', e);
        return {};
    }
};

const writeUiSettings = (updates: {
    nsfwConfirmSkip?: boolean;
    stepperDisplay?: 'inside' | 'above';
    combinedCopyEnabled?: boolean;
    showRootInPaths?: boolean;
    showItemFolderPath?: boolean;
    comfyExportEnabled?: boolean;
}) => {
    try {
        if (typeof window === 'undefined') return;
        const current = readUiSettings();
        const next = { ...current, ...updates };
        localStorage.setItem(UI_STORAGE_KEY, JSON.stringify(next));
        window.dispatchEvent(new CustomEvent('promptgen:ui-update', { detail: next }));
    } catch (e) {
        console.warn('Failed to save UI settings.', e);
    }
};

const readTemplateFolders = (): string[] => {
    try {
        if (typeof window === 'undefined') return [];
        const stored = localStorage.getItem(TEMPLATE_FOLDER_KEY);
        if (!stored) return [];
        const parsed = JSON.parse(stored) as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter((item): item is string => typeof item === 'string')
            .map(item => item.trim())
            .filter(Boolean);
    } catch (e) {
        console.warn('Failed to load template folders.', e);
        return [];
    }
};

const writeTemplateFolders = (folders: string[]) => {
    try {
        if (typeof window === 'undefined') return;
        const unique = Array.from(new Set(folders.map(item => item.trim()).filter(Boolean)));
        localStorage.setItem(TEMPLATE_FOLDER_KEY, JSON.stringify(unique));
    } catch (e) {
        console.warn('Failed to save template folders.', e);
    }
};

const clampPresetResolution = (value: number) => {
    if (!Number.isFinite(value)) return 1024;
    return Math.min(4096, Math.max(64, Math.round(value)));
};

const clampPresetSteps = (value: number) => {
    if (!Number.isFinite(value)) return 28;
    return Math.min(200, Math.max(1, Math.round(value)));
};

const clampPresetCfgScale = (value: number) => {
    if (!Number.isFinite(value)) return 6;
    return Math.min(30, Math.max(0, Math.round(value * 10) / 10));
};

const SortableOptionRow: React.FC<{
    option: TemplateOption;
    onLabelChange: (value: string) => void;
    onValueChange: (value: string) => void;
    onDelete: () => void;
}> = ({ option, onLabelChange, onValueChange, onDelete }) => {
    const { t } = useLanguage();
    const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: option.id });
    const style = {
        transform: CSS.Transform.toString(transform),
        transition
    };

    return (
        <div ref={setNodeRef} style={style} className="flex items-center gap-2">
            <button
                type="button"
                {...attributes}
                {...listeners}
                title={t('ドラッグして並び替え')}
                className="flex h-7 w-7 items-center justify-center rounded bg-slate-800 text-slate-400 hover:text-slate-200"
            >
                <Bars3Icon className="h-4 w-4" />
            </button>
            <input
                type="text"
                value={option.label}
                onChange={(event) => onLabelChange(event.target.value)}
                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
            />
            <input
                type="text"
                value={option.value}
                onChange={(event) => onValueChange(event.target.value)}
                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
            />
            <button
                type="button"
                onClick={onDelete}
                className="px-2 py-1 text-xs rounded bg-slate-800 text-slate-400 hover:text-rose-400"
            >
                {t('削除')}
            </button>
        </div>
    );
};

const TemplateModal: React.FC<{
    template: TemplateItem | null;
    availableFolders: string[];
    defaultFolder?: string;
    onClose: () => void;
    onSave: (template: TemplateItem) => void;
}> = ({ template, availableFolders, defaultFolder, onClose, onSave }) => {
    const { t } = useLanguage();
    const [name, setName] = useState(template?.name ?? '');
    const [folderId, setFolderId] = useState(template?.folderId ?? defaultFolder ?? '');
    const [options, setOptions] = useState<TemplateOption[]>(template?.options ?? []);
    const [allowFree, setAllowFree] = useState(!!template?.allowFree);
    const [spaceEnabled, setSpaceEnabled] = useState(template?.spaceEnabled ?? true);
    const [position, setPosition] = useState<TemplateItem['position']>(template?.position ?? 'before');
    const [newLabel, setNewLabel] = useState('');
    const [newValue, setNewValue] = useState('');

    const canSave = useMemo(() => name.trim().length > 0, [name]);
    const optionSensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    );

    const handleAddOption = () => {
        const label = newLabel.trim();
        const value = (newValue.trim() || label).trim();
        if (!label || !value) return;
        const id = Date.now().toString();
        const next = [...options, { id, label, value }];
        setOptions(next);
        setNewLabel('');
        setNewValue('');
    };

    const handleSave = () => {
        if (!canSave) return;
        const payload: TemplateItem = {
            id: template?.id ?? Date.now().toString(),
            name: name.trim(),
            folderId: folderId.trim() || undefined,
            options,
            allowFree,
            spaceEnabled,
            position
        };
        onSave(payload);
        onClose();
    };

    return (
        <div className="fixed inset-0 z-[100] pointer-events-auto flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-2xl shadow-2xl max-h-[90vh] overflow-hidden flex flex-col">
                <div className="flex items-center justify-between mb-4">
                    <h3 className="text-lg font-bold text-white">{template ? '装飾を編集' : '装飾を追加'}</h3>
                    <button onClick={onClose} className="text-slate-400 hover:text-white text-xl">&times;</button>
                </div>
                <div className="flex flex-col gap-4 flex-1 min-h-0 overflow-y-auto pr-1">
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">{t('装飾名')}</label>
                        <input
                            type="text"
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white focus:border-cyan-500 focus:outline-none"
                            placeholder={t('例: カラー')}
                        />
                    </div>
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">{t('フォルダ（任意）')}</label>
                        <input
                            list="template-folder-options"
                            type="text"
                            value={folderId}
                            onChange={(event) => setFolderId(event.target.value)}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-white focus:border-cyan-500 focus:outline-none"
                            placeholder={t('例: 髪の特徴')}
                        />
                        <datalist id="template-folder-options">
                            {availableFolders.map(folder => (
                                <option key={folder} value={folder} />
                            ))}
                        </datalist>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={allowFree}
                            onChange={(event) => setAllowFree(event.target.checked)}
                            className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                        />
                        <span className="text-sm text-slate-300">{t('自由入力を許可')}</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={spaceEnabled}
                            onChange={(event) => setSpaceEnabled(event.target.checked)}
                            className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                        />
                        <span className="text-sm text-slate-300">{t('装飾とプロンプトの間にスペースを入れる')}</span>
                    </label>
                    <label className="block text-xs text-slate-400">
                        {t('挿入位置')}
                        <select
                            value={position ?? 'before'}
                            onChange={(event) => setPosition(event.target.value as TemplateItem['position'])}
                            className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                        >
                            <option value="before">{t('前方')}</option>
                            <option value="after">{t('後方')}</option>
                        </select>
                    </label>
                    <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3">
                        <div className="flex items-center justify-between mb-2">
                            <span className="text-sm font-bold text-slate-200">{t('候補')}</span>
                            <div className="flex items-center gap-2">
                                <input
                                    type="text"
                                    value={newLabel}
                                    onChange={(event) => setNewLabel(event.target.value)}
                                    className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                    placeholder={t('表示名')}
                                />
                                <input
                                    type="text"
                                    value={newValue}
                                    onChange={(event) => setNewValue(event.target.value)}
                                    className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                    placeholder={t('生成プロンプト（省略可）')}
                                />
                                <button
                                    type="button"
                                    onClick={handleAddOption}
                                    className="px-2 py-1 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                >
                                    {t('追加')}
                                </button>
                            </div>
                        </div>
                        <DndContext
                            sensors={optionSensors}
                            collisionDetection={closestCenter}
                            onDragEnd={(event: DragEndEvent) => {
                                const { active, over } = event;
                                if (!over || active.id === over.id) return;
                                const oldIndex = options.findIndex(item => item.id === active.id);
                                const newIndex = options.findIndex(item => item.id === over.id);
                                if (oldIndex === -1 || newIndex === -1) return;
                                setOptions(arrayMove(options, oldIndex, newIndex));
                            }}
                        >
                            <SortableContext
                                items={options.map(option => option.id)}
                                strategy={rectSortingStrategy}
                            >
                                <div className="max-h-40 overflow-y-auto custom-scrollbar flex flex-col gap-2">
                                    {options.length === 0 && (
                                        <div className="text-xs text-slate-500">{t('候補がまだありません。')}</div>
                                    )}
                                    {options.map(option => (
                                        <SortableOptionRow
                                            key={option.id}
                                            option={option}
                                            onLabelChange={(value) => {
                                                const next = options.map(item => item.id === option.id ? { ...item, label: value } : item);
                                                setOptions(next);
                                            }}
                                            onValueChange={(value) => {
                                                const next = options.map(item => item.id === option.id ? { ...item, value } : item);
                                                setOptions(next);
                                            }}
                                            onDelete={() => setOptions(options.filter(item => item.id !== option.id))}
                                        />
                                    ))}
                                </div>
                            </SortableContext>
                        </DndContext>
                    </div>
                    <div className="flex gap-2 pt-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 px-4 py-2 rounded-lg bg-slate-800 text-slate-400 hover:bg-slate-700"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={!canSave}
                            className={`flex-1 px-4 py-2 rounded-lg font-bold transition-colors ${canSave
                                ? 'bg-cyan-600 text-white hover:bg-cyan-500'
                                : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                                }`}
                        >
                            Save
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

const SortableTemplateRow: React.FC<{
    template: TemplateItem;
    onEdit: () => void;
    onDelete: () => void;
}> = ({ template, onEdit, onDelete }) => {
    const { t } = useLanguage();
    const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: template.id });
    const style = {
        transform: CSS.Transform.toString(transform),
        transition
    };

    return (
        <div ref={setNodeRef} style={style} className="flex items-center justify-between gap-3 border border-slate-700 rounded-lg px-3 py-2">
            <div className="flex items-center gap-3">
                <button
                    type="button"
                    {...attributes}
                    {...listeners}
                    title={t('ドラッグして並び替え')}
                    className="flex h-7 w-7 items-center justify-center rounded bg-slate-800 text-slate-400 hover:text-slate-200"
                >
                    <Bars3Icon className="h-4 w-4" />
                </button>
                <div>
                    <div className="text-sm font-bold text-slate-200">{template.name}</div>
                    {template.folderId && (
                        <div className="text-[10px] text-amber-300">{template.folderId}</div>
                    )}
                    <div className="text-[11px] text-slate-500">
                        {template.options.length} 件
                        {template.allowFree ? ' + 自由入力' : ''}
                    </div>
                </div>
            </div>
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={onEdit}
                    className="px-2 py-1 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                >
                    {t('編集')}
                </button>
                <button
                    type="button"
                    onClick={onDelete}
                    className="px-2 py-1 text-xs rounded bg-slate-800 text-slate-400 hover:text-rose-400"
                >
                    {t('削除')}
                </button>
            </div>
        </div>
    );
};

const SettingsModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
    const { language, setLanguage, t } = useLanguage();
    const { folders, words, cards, templates, favorites, qualityTemplates, setData, addTemplate, updateTemplate, removeTemplate, setFavoritesData, setQualityTemplatesData, nsfwEnabled, showDescendantWords, autoNsfwOn, collapseInactiveFolders, toggleNsfw, toggleShowDescendantWords, toggleAutoNsfwOn, toggleCollapseInactiveFolders } = usePrompt();
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [editingTemplate, setEditingTemplate] = useState<TemplateItem | null>(null);
    const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
    const [isNsfwConfirmOpen, setIsNsfwConfirmOpen] = useState(false);
    const [skipNsfwConfirm, setSkipNsfwConfirm] = useState(false);
    const [nsfwConfirmSkipped, setNsfwConfirmSkipped] = useState(() => {
        const settings = readUiSettings();
        return !!settings.nsfwConfirmSkip;
    });
    const [stepperDisplay, setStepperDisplay] = useState<'inside' | 'above'>(() => {
        const settings = readUiSettings();
        return settings.stepperDisplay ?? 'above';
    });
    const [combinedCopyEnabled, setCombinedCopyEnabled] = useState<boolean>(() => {
        const settings = readUiSettings();
        return !!settings.combinedCopyEnabled;
    });
    const [showItemFolderPath, setShowItemFolderPath] = useState<boolean>(() => {
        const settings = readUiSettings();
        return settings.showItemFolderPath ?? false;
    });
    const [comfyExportEnabled, setComfyExportEnabled] = useState<boolean>(() => {
        const settings = readUiSettings();
        return settings.comfyExportEnabled ?? true;
    });
    
    const [comfyPresetConfig, setComfyPresetConfig] = useState<Record<ComfyQualityPreset, ComfyPresetConfig>>(() => readComfyPresetConfig());
    const comfyPresetConfigRef = useRef<Record<ComfyQualityPreset, ComfyPresetConfig>>(comfyPresetConfig);
    const [activeTab, setActiveTab] = useState<'general' | 'io' | 'templates' | 'comfy'>('general');
    const [importMode, setImportMode] = useState<'all' | 'words' | 'cards' | 'favorites' | 'quality' | 'templates' | null>(null);
    const [pendingWordsImport, setPendingWordsImport] = useState<{ folders: FolderItem[]; words: WordItem[] } | null>(null);
    const [resetAction, setResetAction] = useState<'resetWords' | 'clearWords' | 'clearExtras' | null>(null);
    const [resetConfirmed, setResetConfirmed] = useState(false);
    const [selectedFolderExportIds, setSelectedFolderExportIds] = useState<string[]>([]);
    const [selectedWordExportIds, setSelectedWordExportIds] = useState<string[]>([]);
    const [selectedFavoriteExportIds, setSelectedFavoriteExportIds] = useState<string[]>([]);
    const [selectedQualityExportIds, setSelectedQualityExportIds] = useState<string[]>([]);
    const [selectedTemplateExportIds, setSelectedTemplateExportIds] = useState<string[]>([]);
    const [selectedCardExportIds, setSelectedCardExportIds] = useState<string[]>([]);
    const [selectedCardFolderExportIds, setSelectedCardFolderExportIds] = useState<string[]>([]);
    const [isWordExportPickerOpen, setIsWordExportPickerOpen] = useState(false);
    const [isCardExportPickerOpen, setIsCardExportPickerOpen] = useState(false);
    const [isFavoriteExportPickerOpen, setIsFavoriteExportPickerOpen] = useState(false);
    const [isQualityExportPickerOpen, setIsQualityExportPickerOpen] = useState(false);
    const [isTemplateExportPickerOpen, setIsTemplateExportPickerOpen] = useState(false);
    const [templateFolders, setTemplateFolders] = useState<string[]>(() => readTemplateFolders());
    const [newTemplateFolderName, setNewTemplateFolderName] = useState('');
    const [templateFolderFilter, setTemplateFolderFilter] = useState<string>('all');
    const [wordExportActiveFolderId, setWordExportActiveFolderId] = useState('root');
    const [wordExportSearch, setWordExportSearch] = useState('');
    const [wordExportExpandedFolderIds, setWordExportExpandedFolderIds] = useState<string[]>(['root']);
    const [cardExportSearch, setCardExportSearch] = useState('');
    const [cardExportActiveFolderId, setCardExportActiveFolderId] = useState('root');
    const [cardExportExpandedFolderIds, setCardExportExpandedFolderIds] = useState<string[]>(['root']);
    const templateSensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    );

    const folderById = useMemo(() => {
        return new Map(folders.map(folder => [folder.id, folder]));
    }, [folders]);

    const getFolderPath = useCallback((folderId: string | null) => {
        if (!folderId) return 'root';
        const path: string[] = [];
        let cursor: string | null = folderId;
        while (cursor) {
            const folder = folderById.get(cursor);
            if (!folder) break;
            path.unshift(folder.name);
            cursor = folder.parentId;
        }
        if (path.length === 0) return 'root';
        if (path[0] === 'root') return path.join(' / ');
        return `root / ${path.join(' / ')}`;
    }, [folderById]);

    const favoriteExportOptions = useMemo(() => {
        return favorites
            .map(fav => ({
                id: fav.id,
                label: `${fav.name} (${fav.type})`
            }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [favorites]);

    const qualityExportOptions = useMemo(() => {
        return qualityTemplates
            .map(template => ({
                id: template.id,
                label: `${template.name} (${template.type})`
            }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [qualityTemplates]);

    const templateExportOptions = useMemo(() => {
        return templates
            .map(template => ({
                id: template.id,
                label: `${template.name} (${template.options.length}件)`
            }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [templates]);


    const templateFolderOptions = useMemo(() => {
        const fromTemplates = templates
            .map(template => template.folderId?.trim() ?? '')
            .filter(folder => folder.length > 0);
        const merged = [...templateFolders, ...fromTemplates];
        return Array.from(new Set(merged)).sort((a, b) => a.localeCompare(b));
    }, [templateFolders, templates]);

    const filteredTemplates = useMemo(() => {
        if (templateFolderFilter === 'all') return templates;
        if (templateFolderFilter === '__none__') {
            return templates.filter(template => !(template.folderId && template.folderId.trim()));
        }
        return templates.filter(template => (template.folderId ?? '').trim() === templateFolderFilter);
    }, [templateFolderFilter, templates]);

    const handleAddTemplateFolder = () => {
        const name = newTemplateFolderName.trim();
        if (!name) return;
        const existingFolder = templateFolderOptions.find(folder => folder.toLowerCase() === name.toLowerCase());
        if (existingFolder) {
            setNewTemplateFolderName('');
            setTemplateFolderFilter(existingFolder);
            return;
        }
        const next = [...templateFolders, name];
        setTemplateFolders(next);
        writeTemplateFolders(next);
        setTemplateFolderFilter(name);
        setNewTemplateFolderName('');
    };

    const reorderTemplateSubset = (list: TemplateItem[], orderedSubset: TemplateItem[]) => {
        const orderedIds = new Set(orderedSubset.map(item => item.id));
        const queue = [...orderedSubset];
        return list.map(item => {
            if (!orderedIds.has(item.id)) return item;
            const next = queue.shift();
            return next ?? item;
        });
    };

    const collectDescendantFolderIds = useCallback((startIds: string[]) => {
        const visited = new Set<string>();
        const queue = [...startIds];
        while (queue.length > 0) {
            const current = queue.shift();
            if (!current || visited.has(current)) continue;
            visited.add(current);
            const children = folders.filter(folder => folder.parentId === current);
            for (const child of children) queue.push(child.id);
        }
        return visited;
    }, [folders]);

    const collectAncestorFolderIds = useCallback((startIds: Set<string>) => {
        const visited = new Set<string>();
        for (const startId of startIds) {
            let cursor: string | null = startId;
            while (cursor) {
                const folder = folderById.get(cursor);
                if (!folder) break;
                if (!visited.has(folder.id)) {
                    visited.add(folder.id);
                }
                cursor = folder.parentId ?? null;
            }
        }
        return visited;
    }, [folderById]);

    const selectedFolderIdSet = useMemo(() => new Set(selectedFolderExportIds), [selectedFolderExportIds]);
    const isRootSelectedForExport = selectedFolderIdSet.has('root');
    const selectedFolderDescendantIds = useMemo(() => {
        if (isRootSelectedForExport) {
            return new Set(folders.map(folder => folder.id));
        }
        return collectDescendantFolderIds(selectedFolderExportIds.filter(id => id !== 'root'));
    }, [collectDescendantFolderIds, folders, isRootSelectedForExport, selectedFolderExportIds]);
    const selectedWordIdSet = useMemo(() => new Set(selectedWordExportIds), [selectedWordExportIds]);
    const totalSelectedWordCount = useMemo(() => {
        if (isRootSelectedForExport) return words.length;
        const ids = new Set<string>();
        words.forEach(word => {
            if (selectedFolderDescendantIds.has(word.folderId) || selectedWordIdSet.has(word.id)) {
                ids.add(word.id);
            }
        });
        return ids.size;
    }, [isRootSelectedForExport, selectedFolderDescendantIds, selectedWordIdSet, words]);
    const wordExportVisibleWords = useMemo(() => {
        const query = wordExportSearch.trim().toLowerCase();
        if (query) {
            return words.filter(word => {
                const target = `${word.label_jp} ${word.value_en} ${word.note ?? ''}`.toLowerCase();
                return target.includes(query);
            });
        }
        if (wordExportActiveFolderId === 'root') {
            return words.filter(word => word.folderId === 'root');
        }
        return words.filter(word => word.folderId === wordExportActiveFolderId);
    }, [wordExportActiveFolderId, wordExportSearch, words]);

    const selectedCardFolderIdSet = useMemo(() => new Set(selectedCardFolderExportIds), [selectedCardFolderExportIds]);
    const isRootSelectedForCardExport = selectedCardFolderIdSet.has('root');
    const selectedCardFolderDescendantIds = useMemo(() => {
        if (isRootSelectedForCardExport) {
            return new Set(folders.map(folder => folder.id));
        }
        return collectDescendantFolderIds(selectedCardFolderExportIds.filter(id => id !== 'root'));
    }, [collectDescendantFolderIds, folders, isRootSelectedForCardExport, selectedCardFolderExportIds]);
    const selectedCardIdSet = useMemo(() => new Set(selectedCardExportIds), [selectedCardExportIds]);
    const totalSelectedCardCount = useMemo(() => {
        if (isRootSelectedForCardExport) return cards.length;
        const ids = new Set<string>();
        cards.forEach(card => {
            if (selectedCardFolderDescendantIds.has(card.folderId) || selectedCardIdSet.has(card.id)) {
                ids.add(card.id);
            }
        });
        return ids.size;
    }, [cards, isRootSelectedForCardExport, selectedCardFolderDescendantIds, selectedCardIdSet]);
    const cardExportVisibleCards = useMemo(() => {
        const query = cardExportSearch.trim().toLowerCase();
        if (query) {
            return cards.filter(card => {
                const target = `${card.name} ${getFolderPath(card.folderId)}`.toLowerCase();
                return target.includes(query);
            });
        }
        if (cardExportActiveFolderId === 'root') {
            return cards.filter(card => card.folderId === 'root');
        }
        return cards.filter(card => card.folderId === cardExportActiveFolderId);
    }, [cards, cardExportActiveFolderId, cardExportSearch, getFolderPath]);

    const cardFolderIdsWithCards = useMemo(() => {
        const direct = new Set(cards.map(card => card.folderId));
        const withAncestors = collectAncestorFolderIds(direct);
        direct.forEach(id => withAncestors.add(id));
        return withAncestors;
    }, [cards, collectAncestorFolderIds]);

    const folderChildrenByParent = useMemo(() => {
        const map = new Map<string | null, FolderItem[]>();
        for (const folder of folders) {
            const key = folder.parentId ?? null;
            if (!map.has(key)) map.set(key, []);
            map.get(key)?.push(folder);
        }
        for (const list of map.values()) {
            list.sort((a, b) => a.name.localeCompare(b.name));
        }
        return map;
    }, [folders]);

    useEffect(() => {
        if (!isWordExportPickerOpen) return;
        const next = new Set<string>(['root']);
        let cursor: string | null = wordExportActiveFolderId;
        while (cursor && cursor !== 'root') {
            next.add(cursor);
            const folder = folderById.get(cursor);
            cursor = folder?.parentId ?? null;
        }
        setWordExportExpandedFolderIds(Array.from(next));
    }, [folderById, isWordExportPickerOpen, wordExportActiveFolderId]);

    useEffect(() => {
        if (!isCardExportPickerOpen) return;
        const next = new Set<string>(['root']);
        let cursor: string | null = cardExportActiveFolderId;
        while (cursor && cursor !== 'root') {
            next.add(cursor);
            const folder = folderById.get(cursor);
            cursor = folder?.parentId ?? null;
        }
        setCardExportExpandedFolderIds(Array.from(next));
    }, [folderById, isCardExportPickerOpen, cardExportActiveFolderId]);

    const wordExportExpandedSet = useMemo(() => new Set(wordExportExpandedFolderIds), [wordExportExpandedFolderIds]);
    const toggleWordExportFolderExpanded = (id: string) => {
        setWordExportExpandedFolderIds(prev => prev.includes(id)
            ? prev.filter(item => item !== id)
            : [...prev, id]
        );
    };
    const cardExportExpandedSet = useMemo(() => new Set(cardExportExpandedFolderIds), [cardExportExpandedFolderIds]);
    const toggleCardExportFolderExpanded = (id: string) => {
        setCardExportExpandedFolderIds(prev => prev.includes(id)
            ? prev.filter(item => item !== id)
            : [...prev, id]
        );
    };

    const downloadJson = (payload: unknown, filename: string) => {
        const json = JSON.stringify(payload, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
    };

    const handleExportAll = () => {
        downloadJson({ folders, words, cards, templates, favorites, qualityTemplates, comfyPresets: comfyPresetConfig }, 'promptgen-all.json');
    };

    const handleExportWords = () => {
        downloadJson({ folders, words }, 'promptgen-words.json');
    };

    const handleExportCards = () => {
        downloadJson({ cards }, 'promptgen-cards.json');
    };

    const handleExportSelectedCards = () => {
        if (selectedCardFolderExportIds.length === 0 && selectedCardExportIds.length === 0) {
            alert(t('Exportするデッキを選択してください。'));
            return;
        }
        const isRootSelected = selectedCardFolderExportIds.includes('root');
        const folderIds = isRootSelected
            ? new Set(folders.map(folder => folder.id))
            : collectDescendantFolderIds(selectedCardFolderExportIds.filter(id => id !== 'root'));

        const selectedCardIds = new Set<string>();
        if (isRootSelected) {
            cards.forEach(card => selectedCardIds.add(card.id));
        } else {
            cards.forEach(card => {
                if (folderIds.has(card.folderId)) selectedCardIds.add(card.id);
            });
            selectedCardExportIds.forEach(id => selectedCardIds.add(id));
        }

        const folderIdsFromCards = collectAncestorFolderIds(
            new Set(cards.filter(card => selectedCardIds.has(card.id)).map(card => card.folderId))
        );
        const allFolderIds = isRootSelected
            ? folderIds
            : new Set([...folderIds, ...folderIdsFromCards]);
        const selectedFolders = folders.filter(folder => allFolderIds.has(folder.id));
        const selectedCards = cards.filter(card => selectedCardIds.has(card.id));
        downloadJson({ folders: selectedFolders, cards: selectedCards }, 'promptgen-cards-selected.json');
    };

    const handleExportFavorites = () => {
        downloadJson({ favorites }, 'promptgen-favorites.json');
    };

    const handleExportQuality = () => {
        downloadJson({ qualityTemplates }, 'promptgen-quality-templates.json');
    };

    const handleExportTemplates = () => {
        downloadJson({ templates }, 'promptgen-templates.json');
    };

    const handleExportSelectedTemplates = () => {
        if (selectedTemplateExportIds.length === 0) {
            alert(t('Exportする装飾を選択してください。'));
            return;
        }
        const selected = templates.filter(template => selectedTemplateExportIds.includes(template.id));
        downloadJson({ templates: selected }, 'promptgen-templates-selected.json');
    };

    const handleExportSelectedWords = () => {
        if (selectedFolderExportIds.length === 0 && selectedWordExportIds.length === 0) {
            alert(t('Exportするカードを選択してください。'));
            return;
        }
        const isRootSelected = selectedFolderExportIds.includes('root');
        const folderIds = isRootSelected
            ? new Set(folders.map(folder => folder.id))
            : collectDescendantFolderIds(selectedFolderExportIds.filter(id => id !== 'root'));

        const selectedWordIds = new Set<string>();
        if (isRootSelected) {
            words.forEach(word => selectedWordIds.add(word.id));
        } else {
            words.forEach(word => {
                if (folderIds.has(word.folderId)) selectedWordIds.add(word.id);
            });
            selectedWordExportIds.forEach(id => selectedWordIds.add(id));
        }

        const folderIdsFromWords = collectAncestorFolderIds(
            new Set(words.filter(word => selectedWordIds.has(word.id)).map(word => word.folderId))
        );
        const allFolderIds = isRootSelected
            ? folderIds
            : new Set([...folderIds, ...folderIdsFromWords]);
        const selectedFolders = folders.filter(folder => allFolderIds.has(folder.id));
        const selectedWords = words.filter(word => selectedWordIds.has(word.id));
        downloadJson({ folders: selectedFolders, words: selectedWords }, 'promptgen-words-selected.json');
    };

    const handleExportSelectedFavorites = () => {
        if (selectedFavoriteExportIds.length === 0) {
            alert(t('Exportするお気に入りを選択してください。'));
            return;
        }
        const selected = favorites.filter(fav => selectedFavoriteExportIds.includes(fav.id));
        downloadJson({ favorites: selected }, 'promptgen-favorites-selected.json');
    };

    const handleExportSelectedQuality = () => {
        if (selectedQualityExportIds.length === 0) {
            alert(t('Exportする品質テンプレートを選択してください。'));
            return;
        }
        const selected = qualityTemplates.filter(template => selectedQualityExportIds.includes(template.id));
        downloadJson({ qualityTemplates: selected }, 'promptgen-quality-templates-selected.json');
    };

    const handleToggleFavoriteExport = (id: string) => {
        setSelectedFavoriteExportIds(prev => prev.includes(id)
            ? prev.filter(item => item !== id)
            : [...prev, id]
        );
    };

    const handleToggleQualityExport = (id: string) => {
        setSelectedQualityExportIds(prev => prev.includes(id)
            ? prev.filter(item => item !== id)
            : [...prev, id]
        );
    };

    const handleToggleTemplateExport = (id: string) => {
        setSelectedTemplateExportIds(prev => prev.includes(id)
            ? prev.filter(item => item !== id)
            : [...prev, id]
        );
    };

    const handleToggleFolderExport = (id: string) => {
        if (id === 'root') {
            setSelectedFolderExportIds(prev => prev.includes('root') ? [] : ['root']);
            setSelectedWordExportIds([]);
            return;
        }
        setSelectedFolderExportIds(prev => {
            const withoutRoot = prev.filter(item => item !== 'root');
            if (withoutRoot.includes(id)) {
                return withoutRoot.filter(item => item !== id);
            }
            return [...withoutRoot, id];
        });
    };

    const handleToggleWordExport = (id: string) => {
        if (isRootSelectedForExport) return;
        const targetWord = words.find(word => word.id === id);
        if (targetWord && selectedFolderDescendantIds.has(targetWord.folderId)) return;
        setSelectedWordExportIds(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
    };

    const handleToggleCardFolderExport = (id: string) => {
        if (id === 'root') {
            setSelectedCardFolderExportIds(prev => prev.includes('root') ? [] : ['root']);
            setSelectedCardExportIds([]);
            return;
        }
        setSelectedCardFolderExportIds(prev => {
            const withoutRoot = prev.filter(item => item !== 'root');
            if (withoutRoot.includes(id)) {
                return withoutRoot.filter(item => item !== id);
            }
            return [...withoutRoot, id];
        });
    };

    const handleToggleCardExport = (id: string) => {
        if (isRootSelectedForCardExport) return;
        const targetCard = cards.find(card => card.id === id);
        if (targetCard && selectedCardFolderDescendantIds.has(targetCard.folderId)) return;
        setSelectedCardExportIds(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
    };

    const handleSelectAllVisibleWords = () => {
        if (isRootSelectedForExport) return;
        setSelectedWordExportIds(prev => {
            const next = new Set(prev);
            for (const word of wordExportVisibleWords) {
                if (!selectedFolderDescendantIds.has(word.folderId)) {
                    next.add(word.id);
                }
            }
            return Array.from(next);
        });
    };

    const handleSelectAllVisibleCards = () => {
        if (isRootSelectedForCardExport) return;
        setSelectedCardExportIds(prev => {
            const next = new Set(prev);
            for (const card of cardExportVisibleCards) {
                if (!selectedCardFolderDescendantIds.has(card.folderId)) {
                    next.add(card.id);
                }
            }
            return Array.from(next);
        });
    };

    const handleClearVisibleWords = () => {
        setSelectedWordExportIds(prev => {
            const visibleIds = new Set(wordExportVisibleWords.map(word => word.id));
            return prev.filter(id => !visibleIds.has(id));
        });
    };

    const handleClearVisibleCards = () => {
        setSelectedCardExportIds(prev => {
            const visibleIds = new Set(cardExportVisibleCards.map(card => card.id));
            return prev.filter(id => !visibleIds.has(id));
        });
    };

    const handleClearAllExportSelection = () => {
        setSelectedFolderExportIds([]);
        setSelectedWordExportIds([]);
    };

    const handleClearAllCardExportSelection = () => {
        setSelectedCardFolderExportIds([]);
        setSelectedCardExportIds([]);
    };

    const requestImport = (mode: 'all' | 'words' | 'cards' | 'favorites' | 'quality' | 'templates') => {
        setImportMode(mode);
        fileInputRef.current?.click();
    };

    const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file || !importMode) return;
        try {
            const text = await file.text();
            const parsed = JSON.parse(text) as unknown;
            const parsedRecord = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                ? parsed as Record<string, unknown>
                : {};
            const asArray = (value: unknown): unknown[] | null => Array.isArray(value) ? value : null;
            if (importMode === 'all') {
                const nextFolders = asArray(parsedRecord.folders) as FolderItem[] | null;
                const nextWords = asArray(parsedRecord.words) as WordItem[] | null;
                if (!nextFolders || !nextWords) {
                    alert(t('JSON形式が正しくありません。{ folders: [], words: [] } が必要です。'));
                    return;
                }
                const nextTemplates = (asArray(parsedRecord.templates) ?? []) as TemplateItem[];
                const nextFavorites = (asArray(parsedRecord.favorites) ?? []) as PromptFavorite[];
                const nextQuality = (asArray(parsedRecord.qualityTemplates) ?? []) as PromptFavorite[];
                if (!confirm(t('Importすると現在のデータが上書きされます。続行しますか？'))) return;
                setData({ folders: nextFolders, words: nextWords, templates: nextTemplates, cards: Array.isArray(parsedRecord.cards) ? parsedRecord.cards as CardItem[] : [] });
                setFavoritesData(nextFavorites);
                setQualityTemplatesData(nextQuality);
                if (parsedRecord.comfyPresets && typeof parsedRecord.comfyPresets === 'object' && !Array.isArray(parsedRecord.comfyPresets)) {
                    writeComfyPresetConfig(parsedRecord.comfyPresets as Record<ComfyQualityPreset, ComfyPresetConfig>);
                    setComfyPresetConfig(readComfyPresetConfig());
                }
                alert(t('Importが完了しました。'));
                return;
            }
            if (importMode === 'words') {
                const nextFolders = asArray(parsedRecord.folders) as FolderItem[] | null;
                const nextWords = asArray(parsedRecord.words) as WordItem[] | null;
                if (!nextFolders || !nextWords) {
                    alert(t('JSON形式が正しくありません。{ folders: [], words: [] } が必要です。'));
                    return;
                }
                setPendingWordsImport({ folders: nextFolders, words: nextWords });
                return;
            }
            if (importMode === 'cards') {
                const nextCards = (asArray(parsedRecord.cards) ?? asArray(parsed)) as CardItem[] | null;
                if (!nextCards) {
                    alert(t('JSON形式が正しくありません。{ cards: [] } が必要です。'));
                    return;
                }
                if (!confirm(t('Importすると現在のデッキが上書きされます。続行しますか？'))) return;
                setData({ folders, words, templates, cards: nextCards });
                alert(t('Importが完了しました。'));
                return;
            }
            if (importMode === 'favorites') {
                const nextFavorites = (asArray(parsedRecord.favorites) ?? asArray(parsed)) as PromptFavorite[] | null;
                if (!nextFavorites) {
                    alert(t('JSON形式が正しくありません。{ favorites: [] } が必要です。'));
                    return;
                }
                if (!confirm(t('Importすると現在のお気に入りが上書きされます。続行しますか？'))) return;
                setFavoritesData(nextFavorites);
                alert(t('Importが完了しました。'));
                return;
            }
            if (importMode === 'quality') {
                const nextQuality = (asArray(parsedRecord.qualityTemplates) ?? asArray(parsed)) as PromptFavorite[] | null;
                if (!nextQuality) {
                    alert(t('JSON形式が正しくありません。{ qualityTemplates: [] } が必要です。'));
                    return;
                }
                if (!confirm(t('Importすると現在の品質テンプレートが上書きされます。続行しますか？'))) return;
                setQualityTemplatesData(nextQuality);
                alert(t('Importが完了しました。'));
                return;
            }
            if (importMode === 'templates') {
                const nextTemplates = (asArray(parsedRecord.templates) ?? asArray(parsed)) as TemplateItem[] | null;
                if (!nextTemplates) {
                    alert(t('JSON形式が正しくありません。{ templates: [] } が必要です。'));
                    return;
                }
                if (!confirm(t('Importすると現在の装飾が上書きされます。続行しますか？'))) return;
                setData({ folders, words, templates: nextTemplates, cards });
                alert(t('Importが完了しました。'));
                return;
            }
        } catch (error) {
            console.error('Failed to import data', error);
            alert(t('JSONファイルの読み込みに失敗しました。'));
        } finally {
            if (event.target) event.target.value = '';
            setImportMode(null);
        }
    };

    const applyWordsOverwrite = () => {
        if (!pendingWordsImport) return;
        setData({ folders: pendingWordsImport.folders, words: pendingWordsImport.words, templates, cards });
        setPendingWordsImport(null);
        alert(t('Importが完了しました。'));
    };

    const applyWordsAdd = () => {
        if (!pendingWordsImport) return;
        const folderMap = new Map(folders.map(folder => [folder.id, folder]));
        const wordMap = new Map(words.map(word => [word.id, word]));
        const mergedFolders = [...folders];
        for (const folder of pendingWordsImport.folders) {
            if (!folderMap.has(folder.id)) {
                folderMap.set(folder.id, folder);
                mergedFolders.push(folder);
            }
        }
        const mergedFolderIds = new Set(mergedFolders.map(folder => folder.id));
        const mergedWords = [...words];
        for (const word of pendingWordsImport.words) {
            if (wordMap.has(word.id)) continue;
            if (!mergedFolderIds.has(word.folderId)) continue;
            wordMap.set(word.id, word);
            mergedWords.push(word);
        }
        setData({ folders: mergedFolders, words: mergedWords, templates, cards });
        setPendingWordsImport(null);
        alert(t('Importが完了しました。'));
    };

    const handleToggleNsfw = () => {
        if (nsfwEnabled) {
            toggleNsfw();
            return;
        }
        if (nsfwConfirmSkipped) {
            toggleNsfw();
            return;
        }
        setSkipNsfwConfirm(false);
        setIsNsfwConfirmOpen(true);
    };

    const handleConfirmNsfw = () => {
        if (skipNsfwConfirm) {
            writeUiSettings({ nsfwConfirmSkip: true });
            setNsfwConfirmSkipped(true);
        }
        toggleNsfw();
        setIsNsfwConfirmOpen(false);
    };

    const handleStepperDisplay = (next: 'inside' | 'above') => {
        setStepperDisplay(next);
        writeUiSettings({ stepperDisplay: next });
    };
    const handleCombinedCopyToggle = () => {
        setCombinedCopyEnabled(prev => {
            const next = !prev;
            writeUiSettings({ combinedCopyEnabled: next });
            return next;
        });
    };
    const handleShowFolderPathToggle = () => {
        setShowItemFolderPath(prev => {
            const next = !prev;
            writeUiSettings({ showItemFolderPath: next, showRootInPaths: next });
            return next;
        });
    };
    const handleComfyExportToggle = () => {
        setComfyExportEnabled(prev => {
            const next = !prev;
            writeUiSettings({ comfyExportEnabled: next });
            return next;
        });
    };

    const commitComfyPresetConfig = (next: Record<ComfyQualityPreset, ComfyPresetConfig>) => {
        setComfyPresetConfig(next);
        writeComfyPresetConfig(next);
    };

    const updateComfyPreset = (presetKey: ComfyQualityPreset, updates: Partial<ComfyPresetConfig>) => {
        const current = comfyPresetConfigRef.current;
        const target = current[presetKey];
        if (!target) return;
        const next: Record<ComfyQualityPreset, ComfyPresetConfig> = {
            ...current,
            [presetKey]: {
                ...target,
                ...updates
            }
        };
        commitComfyPresetConfig(next);
    };

    const handleAddComfyPreset = () => {
        const current = comfyPresetConfigRef.current;
        const entries = Object.entries(current) as [ComfyQualityPreset, ComfyPresetConfig][];
        const base = current.standard ?? entries[0]?.[1] ?? DEFAULT_COMFY_PRESET_CONFIG.standard;
        let index = 1;
        let nextId = `preset-${index}`;
        while (current[nextId]) {
            index += 1;
            nextId = `preset-${index}`;
        }
        const next: Record<ComfyQualityPreset, ComfyPresetConfig> = {
            ...current,
            [nextId]: {
                ...base,
                label: `新規プリセット ${index}`,
                description: ''
            }
        };
        commitComfyPresetConfig(next);
    };

    const handleRemoveComfyPreset = (presetKey: ComfyQualityPreset) => {
        if (!confirm(t('このプリセットを削除しますか？'))) return;
        const current = comfyPresetConfigRef.current;
        const entries = Object.entries(current);
        if (entries.length <= 1) {
            alert(t('プリセットは最低1つ必要です。'));
            return;
        }
        if (!current[presetKey]) return;
        const next: Record<ComfyQualityPreset, ComfyPresetConfig> = { ...current };
        delete next[presetKey];
        commitComfyPresetConfig(next);
    };

    const handleResetComfyPresets = () => {
        if (!confirm(t('Comfyプリセットを初期値に戻しますか？'))) return;
        writeComfyPresetConfig(DEFAULT_COMFY_PRESET_CONFIG);
        setComfyPresetConfig(readComfyPresetConfig());
    };

    useEffect(() => {
        comfyPresetConfigRef.current = comfyPresetConfig;
    }, [comfyPresetConfig]);

    useEffect(() => {
        const handlePresetUpdate = (event: Event) => {
            const detail = (event as CustomEvent).detail as Record<ComfyQualityPreset, ComfyPresetConfig> | undefined;
            setComfyPresetConfig(detail ?? readComfyPresetConfig());
        };
        const handleStorage = (event: StorageEvent) => {
            if (event.key !== COMFY_PRESET_STORAGE_KEY) return;
            setComfyPresetConfig(readComfyPresetConfig());
        };
        window.addEventListener(COMFY_PRESET_UPDATE_EVENT, handlePresetUpdate);
        window.addEventListener('storage', handleStorage);
        return () => {
            window.removeEventListener(COMFY_PRESET_UPDATE_EVENT, handlePresetUpdate);
            window.removeEventListener('storage', handleStorage);
        };
    }, []);

    const openResetModal = (action: 'resetWords' | 'clearWords' | 'clearExtras') => {
        setResetAction(action);
        setResetConfirmed(false);
    };

    const applyResetAction = () => {
        if (!resetAction) return;
        if (resetAction === 'resetWords') {
            setData({ folders: initialData.folders, words: initialData.words, templates, cards: [] });
        } else if (resetAction === 'clearWords') {
            setData({ folders: [], words: [], templates, cards: [] });
        } else if (resetAction === 'clearExtras') {
            setFavoritesData([]);
            setQualityTemplatesData([]);
            setData({ folders, words, templates: [], cards });
        }
        setResetAction(null);
        setResetConfirmed(false);
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[100] pointer-events-auto flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="bg-slate-900 border border-slate-700 w-full max-w-2xl h-[80vh] rounded-2xl shadow-2xl flex flex-col">
                <div className="p-4 border-b border-slate-700 flex justify-between items-center bg-slate-950 rounded-t-2xl">
                    <h2 className="text-xl font-bold text-white">{t('設定')}</h2>
                    <button onClick={onClose} className="text-slate-400 hover:text-white text-xl">&times;</button>
                </div>

                <div className="flex-1 flex flex-col min-h-0">
                    <div className="px-4 pt-4">
                        <div className="flex gap-2 border-b border-slate-700 text-xs font-bold uppercase tracking-wider">
                            <button
                                type="button"
                                onClick={() => setActiveTab('general')}
                                className={`px-3 py-2 rounded-t-lg transition-colors ${activeTab === 'general'
                                    ? 'bg-slate-800 text-slate-100 border border-b-0 border-slate-700'
                                    : 'text-slate-500 hover:text-slate-200'
                                    }`}
                            >
                                {t('全体の設定')}
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveTab('io')}
                                className={`px-3 py-2 rounded-t-lg transition-colors ${activeTab === 'io'
                                    ? 'bg-slate-800 text-slate-100 border border-b-0 border-slate-700'
                                    : 'text-slate-500 hover:text-slate-200'
                                    }`}
                            >
                                {t('カードデータのExport/Import')}
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveTab('templates')}
                                className={`px-3 py-2 rounded-t-lg transition-colors ${activeTab === 'templates'
                                    ? 'bg-slate-800 text-slate-100 border border-b-0 border-slate-700'
                                    : 'text-slate-500 hover:text-slate-200'
                                    }`}
                            >
                                {t('装飾の設定')}
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveTab('comfy')}
                                className={`px-3 py-2 rounded-t-lg transition-colors ${activeTab === 'comfy'
                                    ? 'bg-slate-800 text-slate-100 border border-b-0 border-slate-700'
                                    : 'text-slate-500 hover:text-slate-200'
                                    }`}
                            >
                                Comfy JSON
                            </button>
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-4 pt-3 custom-scrollbar">
                        {activeTab === 'general' && (
                            <div className="flex flex-col gap-4">
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <label htmlFor="display-language" className="block text-sm font-bold text-slate-200">{t('言語')}</label>
                                    <p className="text-xs text-slate-400 mt-1 mb-2">{t('表示言語を選択します。')}</p>
                                    <select id="display-language" value={language} onChange={event => setLanguage(event.target.value === 'ko' ? 'ko' : 'ja')}
                                        className="w-full bg-slate-900 border border-slate-600 rounded-lg p-2 text-white">
                                        <option value="ja">日本語</option>
                                        <option value="ko">한국어</option>
                                    </select>
                                </div>
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <h3 className="text-lg font-bold text-white mb-2">{t('全体設定')}</h3>
                                    <div className="flex items-center justify-between">
                                        <div className="flex flex-col">
                                            <span className="text-sm font-bold text-slate-200">{t('NSFWコンテンツ')}</span>
                                            <span className="text-xs text-slate-500">{t('NSFWのフォルダ・カードを全体で有効/無効にします。')}</span>
                                        </div>
                                        <button
                                            onClick={handleToggleNsfw}
                                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${nsfwEnabled ? 'bg-red-500' : 'bg-slate-600'
                                                }`}
                                        >
                                            <span
                                                className={`${nsfwEnabled ? 'translate-x-6' : 'translate-x-1'
                                                    } inline-block h-4 w-4 transform rounded-full bg-white transition-transform`}
                                            />
                                        </button>
                                    </div>
                                    {nsfwEnabled && (
                                        <div className="flex items-center justify-between mt-4">
                                            <div className="flex flex-col">
                                                <span className="text-sm font-bold text-slate-200">{t('NSFW ON時に自動でNSFWを追加')}</span>
                                                <span className="text-xs text-slate-500">{t('NSFW表示がONのとき自動で追加します。')}</span>
                                            </div>
                                            <button
                                                onClick={toggleAutoNsfwOn}
                                                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${autoNsfwOn ? 'bg-cyan-500' : 'bg-slate-600'
                                                    }`}
                                            >
                                                <span
                                                    className={`${autoNsfwOn ? 'translate-x-6' : 'translate-x-1'
                                                        } inline-block h-4 w-4 transform rounded-full bg-white transition-transform`}
                                                />
                                            </button>
                                        </div>
                                    )}
                                    <div className="flex items-center justify-between mt-4">
                                        <div className="flex flex-col">
                                            <span className="text-sm font-bold text-slate-200">{t('下層フォルダのカードを表示')}</span>
                                            <span className="text-xs text-slate-500">{t('選択中フォルダ配下のカードをまとめて表示します。')}</span>
                                        </div>
                                        <button
                                            onClick={toggleShowDescendantWords}
                                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${showDescendantWords ? 'bg-cyan-500' : 'bg-slate-600'
                                                }`}
                                        >
                                            <span
                                                className={`${showDescendantWords ? 'translate-x-6' : 'translate-x-1'
                                                    } inline-block h-4 w-4 transform rounded-full bg-white transition-transform`}
                                            />
                                        </button>
                                    </div>
                                    <div className="flex items-center justify-between mt-4">
                                        <div className="flex flex-col">
                                            <span className="text-sm font-bold text-slate-200">{t('フォルダは選択中のみ展開')}</span>
                                            <span className="text-xs text-slate-500">{t('オフの場合は展開状態を保持します。')}</span>
                                        </div>
                                        <button
                                            onClick={toggleCollapseInactiveFolders}
                                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${collapseInactiveFolders ? 'bg-cyan-500' : 'bg-slate-600'
                                                }`}
                                        >
                                            <span
                                                className={`${collapseInactiveFolders ? 'translate-x-6' : 'translate-x-1'
                                                    } inline-block h-4 w-4 transform rounded-full bg-white transition-transform`}
                                            />
                                        </button>
                                    </div>
                                    <div className="flex items-center justify-between mt-4">
                                        <div className="flex flex-col">
                                            <span className="text-sm font-bold text-slate-200">{t('チップのステッパー表示')}</span>
                                            <span className="text-xs text-slate-500">{t('チップ内に固定するか、上に表示するか選択します。')}</span>
                                        </div>
                                        <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900/60 p-0.5 text-xs">
                                            <button
                                                type="button"
                                                onClick={() => handleStepperDisplay('inside')}
                                                className={`px-2 py-1 rounded-md transition-colors ${stepperDisplay === 'inside'
                                                    ? 'bg-cyan-600 text-white'
                                                    : 'text-slate-400 hover:text-slate-200'
                                                    }`}
                                            >
                                                {t('チップ内')}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleStepperDisplay('above')}
                                                className={`px-2 py-1 rounded-md transition-colors ${stepperDisplay === 'above'
                                                    ? 'bg-cyan-600 text-white'
                                                    : 'text-slate-400 hover:text-slate-200'
                                                    }`}
                                            >
                                                {t('チップ上')}
                                            </button>
                                        </div>
                                    </div>
                                    <div className="flex items-center justify-between mt-4">
                                        <div className="flex flex-col">
                                            <span className="text-sm font-bold text-slate-200">{t('ポジ・ネガを同時コピー')}</span>
                                            <span className="text-xs text-slate-500">{t('両方を1つのテキストでコピーするボタンを表示します。')}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleCombinedCopyToggle}
                                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${combinedCopyEnabled ? 'bg-cyan-500' : 'bg-slate-600'
                                                }`}
                                        >
                                            <span
                                                className={`${combinedCopyEnabled ? 'translate-x-6' : 'translate-x-1'
                                                    } inline-block h-4 w-4 transform rounded-full bg-white transition-transform`}
                                            />
                                        </button>
                                    </div>
                                    <div className="flex items-center justify-between mt-4">
                                        <div className="flex flex-col">
                                            <span className="text-sm font-bold text-slate-200">{t('フォルダパス表示（root含む）')}</span>
                                            <span className="text-xs text-slate-500">{t('デッキやカードの下にフォルダパスを表示します。')}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleShowFolderPathToggle}
                                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${showItemFolderPath ? 'bg-cyan-500' : 'bg-slate-600'
                                                }`}
                                        >
                                            <span
                                                className={`${showItemFolderPath ? 'translate-x-6' : 'translate-x-1'
                                                    } inline-block h-4 w-4 transform rounded-full bg-white transition-transform`}
                                            />
                                        </button>
                                    </div>
                                    <div className="flex items-center justify-between mt-4">
                                        <div className="flex flex-col">
                                            <span className="text-sm font-bold text-slate-200">{'ComfyUI\u6307\u793aJSON\u51fa\u529b\u3092\u8868\u793a'}</span>
                                            <span className="text-xs text-slate-500">{'PromptOutput\u306eComfy\u6307\u793aJSON\u30dc\u30bf\u30f3\u3068\u30e2\u30fc\u30c0\u30eb\u306e\u8868\u793a/\u975e\u8868\u793a\u3092\u5207\u308a\u66ff\u3048\u307e\u3059\u3002'}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleComfyExportToggle}
                                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${comfyExportEnabled ? 'bg-cyan-500' : 'bg-slate-600'}`}
                                        >
                                            <span
                                                className={`${comfyExportEnabled ? 'translate-x-6' : 'translate-x-1'} inline-block h-4 w-4 transform rounded-full bg-white transition-transform`}
                                            />
                                        </button>
                                    </div>
                                </div>
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <h3 className="text-lg font-bold text-white mb-2">{t('初期化・消去')}</h3>
                                    <div className="flex flex-col gap-3">
                                        <button
                                            type="button"
                                            onClick={() => openResetModal('resetWords')}
                                            className="text-left px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-700 text-slate-200 hover:border-cyan-500/40 hover:bg-slate-900"
                                        >
                                            <div className="text-sm font-bold">{t('カードの初期化')}</div>
                                            <div className="text-xs text-slate-500">{t('初期のカードデータに戻します。')}</div>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => openResetModal('clearWords')}
                                            className="text-left px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-700 text-slate-200 hover:border-rose-500/40 hover:bg-slate-900"
                                        >
                                            <div className="text-sm font-bold">{t('カードの全データ消去')}</div>
                                            <div className="text-xs text-slate-500">{t('フォルダとカードをすべて消去します。')}</div>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => openResetModal('clearExtras')}
                                            className="text-left px-3 py-2 rounded-lg bg-slate-900/60 border border-slate-700 text-slate-200 hover:border-rose-500/40 hover:bg-slate-900"
                                        >
                                            <div className="text-sm font-bold">{t('お気に入り・品質テンプレート・装飾の全データ消去')}</div>
                                            <div className="text-xs text-slate-500">{t('お気に入り・品質テンプレート・装飾データを消去します。')}</div>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                        {activeTab === 'io' && (
                            <div className="flex flex-col gap-3">
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <div className="flex items-center justify-between gap-4">
                                        <div>
                                            <div className="text-sm font-bold text-slate-200">{t('全データ')}</div>
                                            <div className="text-xs text-slate-500">{t('カード・お気に入り・品質テンプレート・装飾・Comfyプリセットの全データ')}</div>
                                        </div>
                                        <div className="flex gap-2">
                                            <button
                                                onClick={handleExportAll}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Export
                                            </button>
                                            <button
                                                onClick={() => requestImport('all')}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Import
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <div className="flex items-center justify-between gap-4">
                                        <div>
                                            <div className="text-sm font-bold text-slate-200">{t('カードデータのみ')}</div>
                                            <div className="text-xs text-slate-500">{t('フォルダとカードのデータ')}</div>
                                        </div>
                                        <div className="flex gap-2">
                                            <button
                                                onClick={handleExportWords}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Export
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setIsWordExportPickerOpen(true)}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                {t('選択してExport')}
                                            </button>
                                            <button
                                                onClick={() => requestImport('words')}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Import
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <div className="flex items-center justify-between gap-4">
                                        <div>
                                            <div className="text-sm font-bold text-slate-200">{t('デッキデータのみ')}</div>
                                            <div className="text-xs text-slate-500">{t('デッキのデータ')}</div>
                                        </div>
                                        <div className="flex gap-2">
                                            <button
                                                onClick={handleExportCards}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Export
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setIsCardExportPickerOpen(true)}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                {t('選択してExport')}
                                            </button>
                                            <button
                                                onClick={() => requestImport('cards')}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Import
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <div className="flex items-center justify-between gap-4">
                                        <div>
                                            <div className="text-sm font-bold text-slate-200">{t('お気に入りのみ')}</div>
                                            <div className="text-xs text-slate-500">{t('お気に入りプロンプトのデータ')}</div>
                                        </div>
                                        <div className="flex gap-2">
                                            <button
                                                onClick={handleExportFavorites}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Export
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setIsFavoriteExportPickerOpen(true)}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                {t('選択してExport')}
                                            </button>
                                            <button
                                                onClick={() => requestImport('favorites')}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Import
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <div className="flex items-center justify-between gap-4">
                                        <div>
                                            <div className="text-sm font-bold text-slate-200">{t('品質テンプレートのみ')}</div>
                                            <div className="text-xs text-slate-500">{t('品質テンプレートのデータ')}</div>
                                        </div>
                                        <div className="flex gap-2">
                                            <button
                                                onClick={handleExportQuality}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Export
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setIsQualityExportPickerOpen(true)}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                {t('選択してExport')}
                                            </button>
                                            <button
                                                onClick={() => requestImport('quality')}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Import
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <div className="flex items-center justify-between gap-4">
                                        <div>
                                            <div className="text-sm font-bold text-slate-200">{t('装飾データのみ')}</div>
                                            <div className="text-xs text-slate-500">{t('装飾テンプレートのデータ')}</div>
                                        </div>
                                        <div className="flex gap-2">
                                            <button
                                                onClick={handleExportTemplates}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Export
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setIsTemplateExportPickerOpen(true)}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                {t('選択してExport')}
                                            </button>
                                            <button
                                                onClick={() => requestImport('templates')}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                Import
                                            </button>
                                        </div>
                                    </div>
                                </div>
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept="application/json"
                                    onChange={handleImport}
                                    className="hidden"
                                />
                            </div>
                        )}
                        {activeTab === 'comfy' && (
                            <div className="flex flex-col gap-3">
                                <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                            <div className="text-sm font-bold text-slate-200">{t('ComfyUI 指示JSON 出力設定')}</div>
                                            <div className="text-xs text-slate-500">{t('プリセットの追加・削除・名称/説明編集ができます。変更は即時反映されます。')}</div>
                                        </div>
                                        <div className="flex gap-2">
                                            <button
                                                type="button"
                                                onClick={handleAddComfyPreset}
                                                className="px-3 py-1.5 text-xs rounded bg-cyan-700 text-white hover:bg-cyan-600"
                                            >
                                                {t('プリセット追加')}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleResetComfyPresets}
                                                className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                            >
                                                {t('初期値に戻す')}
                                            </button>
                                        </div>
                                    </div>
                                    <div className="flex items-center justify-between mt-4">
                                        <div className="flex flex-col">
                                            <span className="text-sm font-bold text-slate-200">{t('ComfyUI指示JSON出力を表示')}</span>
                                            <span className="text-xs text-slate-500">{t('PromptOutputのComfy指示JSONボタンとモーダル表示を切り替えます。')}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleComfyExportToggle}
                                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${comfyExportEnabled ? 'bg-cyan-500' : 'bg-slate-600'}`}
                                        >
                                            <span
                                                className={`${comfyExportEnabled ? 'translate-x-6' : 'translate-x-1'} inline-block h-4 w-4 transform rounded-full bg-white transition-transform`}
                                            />
                                        </button>
                                    </div>
                                </div>
                                {(Object.entries(comfyPresetConfig) as [ComfyQualityPreset, ComfyPresetConfig][]).map(([key, preset]) => (
                                    <div key={key} className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="text-[11px] text-slate-400 font-mono">id: {key}</div>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveComfyPreset(key)}
                                                className="px-2 py-1 text-xs rounded bg-rose-900/50 text-rose-200 hover:bg-rose-800/60"
                                            >
                                                {t('消去')}
                                            </button>
                                        </div>
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2">
                                            <input
                                                type="text"
                                                value={preset.label}
                                                onChange={(event) => updateComfyPreset(key, { label: event.target.value })}
                                                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                                placeholder="名称"
                                            />
                                            <input
                                                type="text"
                                                value={preset.description}
                                                onChange={(event) => updateComfyPreset(key, { description: event.target.value })}
                                                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                                placeholder="説明文"
                                            />
                                        </div>
                                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2">
                                            <input
                                                type="number"
                                                min={64}
                                                max={4096}
                                                value={preset.width}
                                                onChange={(event) => {
                                                    const next = Number(event.target.value);
                                                    if (!Number.isFinite(next)) return;
                                                    updateComfyPreset(key, { width: next });
                                                }}
                                                onBlur={() => updateComfyPreset(key, { width: clampPresetResolution(preset.width) })}
                                                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                                placeholder="width"
                                            />
                                            <input
                                                type="number"
                                                min={64}
                                                max={4096}
                                                value={preset.height}
                                                onChange={(event) => {
                                                    const next = Number(event.target.value);
                                                    if (!Number.isFinite(next)) return;
                                                    updateComfyPreset(key, { height: next });
                                                }}
                                                onBlur={() => updateComfyPreset(key, { height: clampPresetResolution(preset.height) })}
                                                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                                placeholder="height"
                                            />
                                            <input
                                                type="number"
                                                min={1}
                                                max={200}
                                                value={preset.steps}
                                                onChange={(event) => {
                                                    const next = Number(event.target.value);
                                                    if (!Number.isFinite(next)) return;
                                                    updateComfyPreset(key, { steps: next });
                                                }}
                                                onBlur={() => updateComfyPreset(key, { steps: clampPresetSteps(preset.steps) })}
                                                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                                placeholder="steps"
                                            />
                                            <input
                                                type="number"
                                                min={0}
                                                max={30}
                                                step={0.1}
                                                value={preset.cfgScale}
                                                onChange={(event) => {
                                                    const next = Number(event.target.value);
                                                    if (!Number.isFinite(next)) return;
                                                    updateComfyPreset(key, { cfgScale: next });
                                                }}
                                                onBlur={() => updateComfyPreset(key, { cfgScale: clampPresetCfgScale(preset.cfgScale) })}
                                                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                                placeholder="cfg"
                                            />
                                        </div>
                                        <div className="grid grid-cols-2 gap-2 mt-2">
                                            <input
                                                type="text"
                                                value={preset.sampler}
                                                onChange={(event) => updateComfyPreset(key, { sampler: event.target.value })}
                                                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                                placeholder="sampler"
                                            />
                                            <input
                                                type="text"
                                                value={preset.scheduler}
                                                onChange={(event) => updateComfyPreset(key, { scheduler: event.target.value })}
                                                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                                placeholder="scheduler"
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                        {activeTab === 'templates' && (
                            <div className="bg-slate-800 p-4 rounded-xl border border-slate-700">
                                <div className="flex items-center justify-between mb-3">
                                    <h3 className="text-lg font-bold text-white">{t('装飾')}</h3>
                                    <button
                                        onClick={() => {
                                            setEditingTemplate(null);
                                            setIsTemplateModalOpen(true);
                                        }}
                                        className="px-3 py-1.5 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                    >
                                        {t('追加')}
                                    </button>
                                </div>
                                <div className="mb-3 grid grid-cols-1 md:grid-cols-[1fr,220px] gap-2">
                                    <div className="flex items-center gap-2">
                                        <input
                                            type="text"
                                            value={newTemplateFolderName}
                                            onChange={(event) => setNewTemplateFolderName(event.target.value)}
                                            className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                            placeholder="フォルダ名を入力..."
                                        />
                                        <button
                                            type="button"
                                            onClick={handleAddTemplateFolder}
                                            className="px-3 py-2 text-xs rounded bg-slate-700 text-slate-200 hover:bg-slate-600"
                                        >
                                            {t('フォルダ追加')}
                                        </button>
                                    </div>
                                    <select
                                        value={templateFolderFilter}
                                        onChange={(event) => setTemplateFolderFilter(event.target.value)}
                                        className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
                                    >
                                        <option value="all">{t('すべて表示')}</option>
                                        <option value="__none__">{t('未分類')}</option>
                                        {templateFolderOptions.map(folder => (
                                            <option key={folder} value={folder}>{folder}</option>
                                        ))}
                                    </select>
                                </div>
                                <DndContext
                                    sensors={templateSensors}
                                    collisionDetection={closestCenter}
                                    onDragEnd={(event: DragEndEvent) => {
                                        const { active, over } = event;
                                        if (!over || active.id === over.id) return;
                                        const oldIndex = filteredTemplates.findIndex(item => item.id === active.id);
                                        const newIndex = filteredTemplates.findIndex(item => item.id === over.id);
                                        if (oldIndex === -1 || newIndex === -1) return;
                                        const ordered = arrayMove(filteredTemplates, oldIndex, newIndex);
                                        const nextTemplates = templateFolderFilter === 'all'
                                            ? ordered
                                            : reorderTemplateSubset(templates, ordered);
                                        setData({ folders, words, templates: nextTemplates, cards });
                                    }}
                                >
                                    <SortableContext
                                        items={filteredTemplates.map(template => template.id)}
                                        strategy={rectSortingStrategy}
                                    >
                                        <div className="flex flex-col gap-2">
                                            {filteredTemplates.length === 0 && (
                                                <div className="text-xs text-slate-500">{t('装飾がありません。')}</div>
                                            )}
                                            {filteredTemplates.map(template => (
                                                <SortableTemplateRow
                                                    key={template.id}
                                                    template={template}
                                                    onEdit={() => {
                                                        setEditingTemplate(template);
                                                        setIsTemplateModalOpen(true);
                                                    }}
                                                    onDelete={() => {
                                                        if (!confirm(t('この装飾を削除します。紐付いたカードは通常カードに戻ります。よろしいですか？'))) return;
                                                        removeTemplate(template.id);
                                                    }}
                                                />
                                            ))}
                                        </div>
                                    </SortableContext>
                                </DndContext>
                            </div>
                        )}
                    </div>
                </div>
                <div className="p-4 border-t border-slate-700 bg-slate-950 rounded-b-2xl flex items-center justify-end gap-3">
                    <button
                        onClick={onClose}
                        className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-400 hover:bg-slate-700"
                    >
                        {t('閉じる')}
                    </button>
                </div>
            </div>
            {isNsfwConfirmOpen && (
                <div className="fixed inset-0 z-[110] pointer-events-auto flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-md shadow-2xl flex flex-col gap-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">{t('コンテンツ表示の確認')}</h3>
                            <button
                                onClick={() => setIsNsfwConfirmOpen(false)}
                                className="text-slate-400 hover:text-white text-xl"
                            >
                                &times;
                            </button>
                        </div>
                        <div className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                            NSFW表示を有効にすると、
                            一部ユーザーにとって不適切と感じられる表現が表示される可能性があります
                            本機能の利用はご自身の判断と責任で行ってください
                        </div>
                        <label className="flex items-center gap-2 text-sm text-slate-300">
                            <input
                                type="checkbox"
                                checked={skipNsfwConfirm}
                                onChange={(event) => setSkipNsfwConfirm(event.target.checked)}
                                className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                            />
                            <span>{t('次回からこの表示をしない')}</span>
                        </label>
                        <div className="flex gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => setIsNsfwConfirmOpen(false)}
                                className="flex-1 px-4 py-2 rounded-lg bg-slate-800 text-slate-400 hover:bg-slate-700"
                            >
                                {t('キャンセル')}
                            </button>
                            <button
                                type="button"
                                onClick={handleConfirmNsfw}
                                className="flex-1 px-4 py-2 rounded-lg bg-red-600 text-white hover:bg-red-500 font-bold"
                            >
                                {t('同意して表示')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {pendingWordsImport && (
                <div className="fixed inset-0 z-[110] pointer-events-auto flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-md shadow-2xl flex flex-col gap-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">{t('カードデータのImport')}</h3>
                            <button
                                onClick={() => setPendingWordsImport(null)}
                                className="text-slate-400 hover:text-white text-xl"
                            >
                                &times;
                            </button>
                        </div>
                        <div className="text-sm text-slate-300 leading-relaxed">
                            {t('Import方法を選択してください。')}
                        </div>
                        <div className="text-xs text-slate-500 leading-relaxed">
                            {t('上書き: 既存のカードをImportデータで置き換えます。Importデータにないカードは削除されます。')}
                            <br />
                            {t('追加: 既存のカードにないカードのみ追加します。')}
                        </div>
                        <div className="flex gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => setPendingWordsImport(null)}
                                className="flex-1 px-4 py-2 rounded-lg bg-slate-800 text-slate-400 hover:bg-slate-700"
                            >
                                {t('キャンセル')}
                            </button>
                            <button
                                type="button"
                                onClick={applyWordsOverwrite}
                                className="flex-1 px-4 py-2 rounded-lg bg-slate-700 text-slate-100 hover:bg-slate-600 font-bold"
                            >
                                {t('上書き')}
                            </button>
                            <button
                                type="button"
                                onClick={applyWordsAdd}
                                className="flex-1 px-4 py-2 rounded-lg bg-slate-800 text-rose-300 hover:bg-slate-700 hover:text-rose-200 font-bold border border-rose-500/40"
                            >
                                {t('追加')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {isWordExportPickerOpen && (
                <div className="fixed inset-0 z-[110] pointer-events-auto flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-5xl shadow-2xl flex flex-col gap-4 max-h-[90vh]">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">{t('カードを選択')}</h3>
                            <button
                                onClick={() => setIsWordExportPickerOpen(false)}
                                className="text-slate-400 hover:text-white text-xl"
                            >
                                &times;
                            </button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="text-xs text-slate-400">
                                {t('フォルダ選択:')} <span className="text-slate-200 font-bold">{selectedFolderExportIds.length}</span>
                                {' '}・カード選択: <span className="text-slate-200 font-bold">{selectedWordExportIds.length}</span>
                                {' '}・合計カード: <span className="text-cyan-300 font-bold">{totalSelectedWordCount}</span>
                                {isRootSelectedForExport && <span className="ml-2 text-[10px] text-cyan-300">{t('全カード選択中')}</span>}
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={handleClearAllExportSelection}
                                    className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                >
                                    {t('全解除')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (selectedFolderExportIds.length === 0 && selectedWordExportIds.length === 0) {
                                            alert(t('Exportするカードを選択してください。'));
                                            return;
                                        }
                                        handleExportSelectedWords();
                                        setIsWordExportPickerOpen(false);
                                    }}
                                    className="px-3 py-1.5 text-xs rounded bg-cyan-600 text-white hover:bg-cyan-500 font-bold"
                                >
                                    {t('選択してExport')}
                                </button>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-[240px,1fr] gap-4 min-h-0 flex-1">
                            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 overflow-y-auto custom-scrollbar">
                                {(() => {
                                    const rootFolders = folderChildrenByParent.get('root') ?? folderChildrenByParent.get(null) ?? [];
                                    const renderFolder = (target: FolderItem, depth: number): React.ReactNode => {
                                        const children = folderChildrenByParent.get(target.id) ?? [];
                                        const hasChildren = children.length > 0;
                                        const isSelected = selectedFolderIdSet.has(target.id);
                                        const isActive = wordExportActiveFolderId === target.id;
                                        const isExpanded = wordExportExpandedSet.has(target.id);
                                        const isDisabled = isRootSelectedForExport && !isSelected;
                                        return (
                                            <div key={target.id}>
                                                <div className="flex items-center gap-2" style={{ paddingLeft: depth * 12 }}>
                                                    <button
                                                        type="button"
                                                        onClick={() => hasChildren && toggleWordExportFolderExpanded(target.id)}
                                                        className={`flex h-4 w-4 items-center justify-center text-slate-500 ${hasChildren ? 'hover:text-slate-200' : 'opacity-30'}`}
                                                        title={hasChildren ? (isExpanded ? '折りたたむ' : '展開') : '子要素なし'}
                                                    >
                                                        {hasChildren ? (isExpanded ? <ChevronDownIcon className="h-3 w-3" /> : <ChevronRightIcon className="h-3 w-3" />) : <span className="h-3 w-3" />}
                                                    </button>
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        disabled={isDisabled}
                                                        onChange={() => handleToggleFolderExport(target.id)}
                                                        className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={() => setWordExportActiveFolderId(target.id)}
                                                        className={`text-sm ${isActive ? 'text-cyan-300 font-bold' : 'text-slate-300'} ${isDisabled ? 'opacity-50' : ''}`}
                                                    >
                                                        {target.name}
                                                    </button>
                                                </div>
                                                {hasChildren && isExpanded && children.map(child => renderFolder(child, depth + 1))}
                                            </div>
                                        );
                                    };
                                    return (
                                        <>
                                            <div className="flex items-center gap-2 mb-2">
                                                <button
                                                    type="button"
                                                    onClick={() => toggleWordExportFolderExpanded('root')}
                                                    className="flex h-4 w-4 items-center justify-center text-slate-500 hover:text-slate-200"
                                                    title={wordExportExpandedSet.has('root') ? '折りたたむ' : '展開'}
                                                >
                                                    {wordExportExpandedSet.has('root')
                                                        ? <ChevronDownIcon className="h-3 w-3" />
                                                        : <ChevronRightIcon className="h-3 w-3" />}
                                                </button>
                                                <input
                                                    type="checkbox"
                                                    checked={selectedFolderIdSet.has('root')}
                                                    onChange={() => handleToggleFolderExport('root')}
                                                    className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setWordExportActiveFolderId('root')}
                                                    className={`text-sm ${wordExportActiveFolderId === 'root' ? 'text-cyan-300 font-bold' : 'text-slate-300'}`}
                                                >
                                                    root
                                                </button>
                                            </div>
                                            {wordExportExpandedSet.has('root') && rootFolders.map(folder => renderFolder(folder, 1))}
                                        </>
                                    );
                                })()}
                            </div>
                            <div className="flex flex-col gap-3 min-h-0">
                                <div className="flex flex-col gap-2">
                                    <input
                                        type="search"
                                        value={wordExportSearch}
                                        onChange={(event) => setWordExportSearch(event.target.value)}
                                        className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                                        placeholder="カードを検索..."
                                    />
                                    <div className="flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={handleSelectAllVisibleWords}
                                            className="px-2 py-1 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                        >
                                            {t('表示中を全選択')}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleClearVisibleWords}
                                            className="px-2 py-1 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                        >
                                            {t('表示中を解除')}
                                        </button>
                                        {wordExportSearch && (
                                            <span className="text-[10px] text-slate-500">
                                                検索結果: {wordExportVisibleWords.length} 件
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 overflow-y-auto custom-scrollbar flex-1">
                                    {wordExportVisibleWords.length === 0 && (
                                        <div className="text-xs text-slate-500">{t('カードがありません。')}</div>
                                    )}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                        {wordExportVisibleWords.map(word => {
                                            const isImplicit = isRootSelectedForExport || selectedFolderDescendantIds.has(word.folderId);
                                            const isSelected = isImplicit || selectedWordIdSet.has(word.id);
                                            return (
                                                <label
                                                    key={word.id}
                                                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${isSelected ? 'border-cyan-500/50 bg-cyan-500/10' : 'border-slate-800 bg-slate-900/40'}`}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        disabled={isImplicit}
                                                        onChange={() => handleToggleWordExport(word.id)}
                                                        className="mt-1 rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                                    />
                                                    <div className="flex-1">
                                                        <div className="font-semibold text-slate-200">{word.label_jp}</div>
                                                        <div className="text-[10px] text-slate-500">{word.value_en}</div>
                                                        {wordExportSearch && (
                                                            <div className="text-[10px] text-slate-500">{getFolderPath(word.folderId)}</div>
                                                        )}
                                                        {isImplicit && (
                                                            <div className="text-[10px] text-cyan-300 mt-1">{t('フォルダ選択に含まれます')}</div>
                                                        )}
                                                    </div>
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {isFavoriteExportPickerOpen && (
                <div className="fixed inset-0 z-[110] pointer-events-auto flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col gap-4 max-h-[90vh]">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">{t('お気に入りを選択')}</h3>
                            <button
                                onClick={() => setIsFavoriteExportPickerOpen(false)}
                                className="text-slate-400 hover:text-white text-xl"
                            >
                                &times;
                            </button>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <div className="text-xs text-slate-400">
                                {t('選択数:')} <span className="text-cyan-300 font-bold">{selectedFavoriteExportIds.length}</span>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => setSelectedFavoriteExportIds(favoriteExportOptions.map(option => option.id))}
                                    className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                >
                                    {t('全選択')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelectedFavoriteExportIds([])}
                                    className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                >
                                    {t('解除')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (selectedFavoriteExportIds.length === 0) {
                                            alert(t('Exportするお気に入りを選択してください。'));
                                            return;
                                        }
                                        handleExportSelectedFavorites();
                                        setIsFavoriteExportPickerOpen(false);
                                    }}
                                    className="px-3 py-1.5 text-xs rounded bg-cyan-600 text-white hover:bg-cyan-500 font-bold"
                                >
                                    {t('選択してExport')}
                                </button>
                            </div>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 overflow-y-auto custom-scrollbar">
                            {favoriteExportOptions.length === 0 && (
                                <div className="text-xs text-slate-500">{t('お気に入りがありません。')}</div>
                            )}
                            <div className="flex flex-col gap-2">
                                {favoriteExportOptions.map(option => (
                                    <label key={option.id} className="flex items-center gap-2 text-sm text-slate-300">
                                        <input
                                            type="checkbox"
                                            checked={selectedFavoriteExportIds.includes(option.id)}
                                            onChange={() => handleToggleFavoriteExport(option.id)}
                                            className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                        />
                                        <span>{option.label}</span>
                                    </label>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {isQualityExportPickerOpen && (
                <div className="fixed inset-0 z-[110] pointer-events-auto flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col gap-4 max-h-[90vh]">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">{t('品質テンプレートを選択')}</h3>
                            <button
                                onClick={() => setIsQualityExportPickerOpen(false)}
                                className="text-slate-400 hover:text-white text-xl"
                            >
                                &times;
                            </button>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <div className="text-xs text-slate-400">
                                {t('選択数:')} <span className="text-cyan-300 font-bold">{selectedQualityExportIds.length}</span>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => setSelectedQualityExportIds(qualityExportOptions.map(option => option.id))}
                                    className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                >
                                    {t('全選択')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelectedQualityExportIds([])}
                                    className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                >
                                    {t('解除')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (selectedQualityExportIds.length === 0) {
                                            alert(t('Exportする品質テンプレートを選択してください。'));
                                            return;
                                        }
                                        handleExportSelectedQuality();
                                        setIsQualityExportPickerOpen(false);
                                    }}
                                    className="px-3 py-1.5 text-xs rounded bg-cyan-600 text-white hover:bg-cyan-500 font-bold"
                                >
                                    {t('選択してExport')}
                                </button>
                            </div>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 overflow-y-auto custom-scrollbar">
                            {qualityExportOptions.length === 0 && (
                                <div className="text-xs text-slate-500">{t('品質テンプレートがありません。')}</div>
                            )}
                            <div className="flex flex-col gap-2">
                                {qualityExportOptions.map(option => (
                                    <label key={option.id} className="flex items-center gap-2 text-sm text-slate-300">
                                        <input
                                            type="checkbox"
                                            checked={selectedQualityExportIds.includes(option.id)}
                                            onChange={() => handleToggleQualityExport(option.id)}
                                            className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                        />
                                        <span>{option.label}</span>
                                    </label>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {isTemplateExportPickerOpen && (
                <div className="fixed inset-0 z-[110] pointer-events-auto flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col gap-4 max-h-[90vh]">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">{t('装飾テンプレートを選択')}</h3>
                            <button
                                onClick={() => setIsTemplateExportPickerOpen(false)}
                                className="text-slate-400 hover:text-white text-xl"
                            >
                                &times;
                            </button>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <div className="text-xs text-slate-400">
                                {t('選択数:')} <span className="text-cyan-300 font-bold">{selectedTemplateExportIds.length}</span>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => setSelectedTemplateExportIds(templateExportOptions.map(option => option.id))}
                                    className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                >
                                    {t('全選択')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelectedTemplateExportIds([])}
                                    className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                >
                                    {t('解除')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (selectedTemplateExportIds.length === 0) {
                                            alert(t('Exportする装飾を選択してください。'));
                                            return;
                                        }
                                        handleExportSelectedTemplates();
                                        setIsTemplateExportPickerOpen(false);
                                    }}
                                    className="px-3 py-1.5 text-xs rounded bg-cyan-600 text-white hover:bg-cyan-500 font-bold"
                                >
                                    {t('選択してExport')}
                                </button>
                            </div>
                        </div>
                        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 overflow-y-auto custom-scrollbar">
                            {templateExportOptions.length === 0 && (
                                <div className="text-xs text-slate-500">{t('装飾がありません。')}</div>
                            )}
                            <div className="flex flex-col gap-2">
                                {templateExportOptions.map(option => (
                                    <label key={option.id} className="flex items-center gap-2 text-sm text-slate-300">
                                        <input
                                            type="checkbox"
                                            checked={selectedTemplateExportIds.includes(option.id)}
                                            onChange={() => handleToggleTemplateExport(option.id)}
                                            className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                        />
                                        <span>{option.label}</span>
                                    </label>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {isCardExportPickerOpen && (
                <div className="fixed inset-0 z-[110] pointer-events-auto flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-5xl shadow-2xl flex flex-col gap-4 max-h-[90vh]">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">{t('デッキを選択')}</h3>
                            <button
                                onClick={() => setIsCardExportPickerOpen(false)}
                                className="text-slate-400 hover:text-white text-xl"
                            >
                                &times;
                            </button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="text-xs text-slate-400">
                                {t('フォルダ選択:')} <span className="text-slate-200 font-bold">{selectedCardFolderExportIds.length}</span>
                                {' '}・デッキ選択: <span className="text-slate-200 font-bold">{selectedCardExportIds.length}</span>
                                {' '}・合計デッキ: <span className="text-cyan-300 font-bold">{totalSelectedCardCount}</span>
                                {isRootSelectedForCardExport && <span className="ml-2 text-[10px] text-cyan-300">{t('全デッキ選択中')}</span>}
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={handleClearAllCardExportSelection}
                                    className="px-3 py-1.5 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                >
                                    {t('全解除')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (selectedCardFolderExportIds.length === 0 && selectedCardExportIds.length === 0) {
                                            alert(t('Exportするデッキを選択してください。'));
                                            return;
                                        }
                                        handleExportSelectedCards();
                                        setIsCardExportPickerOpen(false);
                                    }}
                                    className="px-3 py-1.5 text-xs rounded bg-cyan-600 text-white hover:bg-cyan-500 font-bold"
                                >
                                    {t('選択してExport')}
                                </button>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-[240px,1fr] gap-4 min-h-0 flex-1">
                            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 overflow-y-auto custom-scrollbar">
                                {(() => {
                                    const rootFolders = (folderChildrenByParent.get('root') ?? folderChildrenByParent.get(null) ?? [])
                                        .filter(folder => cardFolderIdsWithCards.has(folder.id));
                                    const renderFolder = (target: FolderItem, depth: number): React.ReactNode => {
                                        if (!cardFolderIdsWithCards.has(target.id)) return null;
                                        const children = (folderChildrenByParent.get(target.id) ?? [])
                                            .filter(folder => cardFolderIdsWithCards.has(folder.id));
                                        const hasChildren = children.length > 0;
                                        const isSelected = selectedCardFolderIdSet.has(target.id);
                                        const isActive = cardExportActiveFolderId === target.id;
                                        const isExpanded = cardExportExpandedSet.has(target.id);
                                        const isDisabled = isRootSelectedForCardExport && !isSelected;
                                        return (
                                            <div key={target.id}>
                                                <div className="flex items-center gap-2" style={{ paddingLeft: depth * 12 }}>
                                                    <button
                                                        type="button"
                                                        onClick={() => hasChildren && toggleCardExportFolderExpanded(target.id)}
                                                        className={`flex h-4 w-4 items-center justify-center text-slate-500 ${hasChildren ? 'hover:text-slate-200' : 'opacity-30'}`}
                                                        title={hasChildren ? (isExpanded ? '折りたたむ' : '展開') : '子要素なし'}
                                                    >
                                                        {hasChildren ? (isExpanded ? <ChevronDownIcon className="h-3 w-3" /> : <ChevronRightIcon className="h-3 w-3" />) : <span className="h-3 w-3" />}
                                                    </button>
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        disabled={isDisabled}
                                                        onChange={() => handleToggleCardFolderExport(target.id)}
                                                        className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={() => setCardExportActiveFolderId(target.id)}
                                                        className={`text-sm ${isActive ? 'text-cyan-300 font-bold' : 'text-slate-300'} ${isDisabled ? 'opacity-50' : ''}`}
                                                    >
                                                        {target.name}
                                                    </button>
                                                </div>
                                                {hasChildren && isExpanded && children.map(child => renderFolder(child, depth + 1))}
                                            </div>
                                        );
                                    };
                                    return (
                                        <>
                                            <div className="flex items-center gap-2 mb-2">
                                                <button
                                                    type="button"
                                                    onClick={() => toggleCardExportFolderExpanded('root')}
                                                    className="flex h-4 w-4 items-center justify-center text-slate-500 hover:text-slate-200"
                                                    title={cardExportExpandedSet.has('root') ? '折りたたむ' : '展開'}
                                                >
                                                    {cardExportExpandedSet.has('root')
                                                        ? <ChevronDownIcon className="h-3 w-3" />
                                                        : <ChevronRightIcon className="h-3 w-3" />}
                                                </button>
                                                <input
                                                    type="checkbox"
                                                    checked={selectedCardFolderIdSet.has('root')}
                                                    onChange={() => handleToggleCardFolderExport('root')}
                                                    className="rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setCardExportActiveFolderId('root')}
                                                    className={`text-sm ${cardExportActiveFolderId === 'root' ? 'text-cyan-300 font-bold' : 'text-slate-300'}`}
                                                >
                                                    root
                                                </button>
                                            </div>
                                            {cardExportExpandedSet.has('root') && rootFolders.map(folder => renderFolder(folder, 1))}
                                        </>
                                    );
                                })()}
                            </div>
                            <div className="flex flex-col gap-3 min-h-0">
                                <div className="flex flex-col gap-2">
                                    <input
                                        type="search"
                                        value={cardExportSearch}
                                        onChange={(event) => setCardExportSearch(event.target.value)}
                                        className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                                        placeholder="デッキを検索..."
                                    />
                                    <div className="flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={handleSelectAllVisibleCards}
                                            className="px-2 py-1 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                        >
                                            {t('表示中を全選択')}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleClearVisibleCards}
                                            className="px-2 py-1 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                                        >
                                            {t('表示中を解除')}
                                        </button>
                                        {cardExportSearch && (
                                            <span className="text-[10px] text-slate-500">
                                                検索結果: {cardExportVisibleCards.length} 件
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 overflow-y-auto custom-scrollbar flex-1">
                                    {cardExportVisibleCards.length === 0 && (
                                        <div className="text-xs text-slate-500">{t('デッキがありません。')}</div>
                                    )}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                        {cardExportVisibleCards.map(card => {
                                            const isImplicit = isRootSelectedForCardExport || selectedCardFolderDescendantIds.has(card.folderId);
                                            const isSelected = isImplicit || selectedCardIdSet.has(card.id);
                                            return (
                                                <label
                                                    key={card.id}
                                                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${isSelected ? 'border-cyan-500/50 bg-cyan-500/10' : 'border-slate-800 bg-slate-900/40'}`}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        disabled={isImplicit}
                                                        onChange={() => handleToggleCardExport(card.id)}
                                                        className="mt-1 rounded bg-slate-800 border-slate-600 text-cyan-500 focus:ring-cyan-500/50"
                                                    />
                                                    <div className="flex-1">
                                                        <div className="font-semibold text-slate-200">{card.name}</div>
                                                        {cardExportSearch && (
                                                            <div className="text-[10px] text-slate-500">{getFolderPath(card.folderId)}</div>
                                                        )}
                                                        {isImplicit && (
                                                            <div className="text-[10px] text-cyan-300 mt-1">{t('フォルダ選択に含まれます')}</div>
                                                        )}
                                                    </div>
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {resetAction && (
                <div className="fixed inset-0 z-[110] pointer-events-auto flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-md shadow-2xl flex flex-col gap-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-lg font-bold text-white">{t('初期化・消去の確認')}</h3>
                            <button
                                onClick={() => setResetAction(null)}
                                className="text-slate-400 hover:text-white text-xl"
                            >
                                &times;
                            </button>
                        </div>
                        <div className="text-sm text-slate-300 leading-relaxed">
                            {t('この操作は取り消せません。編集データがある場合は事前に保存することを推奨します。')}
                        </div>
                        <div className="text-xs text-slate-500 leading-relaxed">
                            {resetAction === 'resetWords' && 'カードの初期化を行います。'}
                            {resetAction === 'clearWords' && 'カード・フォルダの全データを消去します。'}
                            {resetAction === 'clearExtras' && 'お気に入り・品質テンプレート・装飾データを消去します。'}
                        </div>
                        <label className="flex items-center gap-2 text-sm text-slate-300">
                            <input
                                type="checkbox"
                                checked={resetConfirmed}
                                onChange={(event) => setResetConfirmed(event.target.checked)}
                                className="rounded bg-slate-800 border-slate-600 text-rose-500 focus:ring-rose-500/50"
                            />
                            <span>{t('内容を確認しました')}</span>
                        </label>
                        <div className="flex gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => setResetAction(null)}
                                className="flex-1 px-4 py-2 rounded-lg bg-slate-800 text-slate-400 hover:bg-slate-700"
                            >
                                {t('キャンセル')}
                            </button>
                            <button
                                type="button"
                                onClick={applyResetAction}
                                disabled={!resetConfirmed}
                                className={`flex-1 px-4 py-2 rounded-lg font-bold ${resetConfirmed
                                    ? 'bg-rose-600 text-white hover:bg-rose-500'
                                    : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                                    }`}
                            >
                                {t('実行')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {isTemplateModalOpen && (
                <TemplateModal
                    key={editingTemplate?.id ?? 'new'}
                    template={editingTemplate}
                    availableFolders={templateFolderOptions}
                    defaultFolder={templateFolderFilter !== 'all' && templateFolderFilter !== '__none__' ? templateFolderFilter : undefined}
                    onClose={() => setIsTemplateModalOpen(false)}
                    onSave={(payload) => {
                    if (payload.folderId && !templateFolderOptions.some(folder => folder.toLowerCase() === payload.folderId?.toLowerCase())) {
                        const nextFolders = [...templateFolders, payload.folderId];
                        setTemplateFolders(nextFolders);
                        writeTemplateFolders(nextFolders);
                    }
                    if (editingTemplate) {
                        updateTemplate(payload);
                        return;
                    }
                    addTemplate(payload);
                    }}
                />
            )}
        </div>
    );
};

export default SettingsModal;
