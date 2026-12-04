/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { korean } from './korean';

export type Language = 'ja' | 'ko';
const LANGUAGE_KEY = 'promptgen:language';
type LanguageContextValue = { language: Language; setLanguage: (language: Language) => void; t: (text: string) => string };
const LanguageContext = createContext<LanguageContextValue | null>(null);

function readLanguage(): Language {
    try { return localStorage.getItem(LANGUAGE_KEY) === 'ko' ? 'ko' : 'ja'; }
    catch { return 'ja'; }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
    const [language, setLanguage] = useState<Language>(readLanguage);
    useEffect(() => { document.documentElement.lang = language; }, [language]);
    const changeLanguage = (next: Language) => {
        setLanguage(next);
        try { localStorage.setItem(LANGUAGE_KEY, next); } catch { /* Storage may be unavailable. */ }
    };
    const t = (text: string) => language === 'ko' ? korean[text] ?? text : text;
    return <LanguageContext.Provider value={{ language, setLanguage: changeLanguage, t }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
    const context = useContext(LanguageContext);
    if (!context) throw new Error('LanguageProvider is missing');
    return context;
}
