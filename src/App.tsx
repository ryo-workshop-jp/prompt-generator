import { PromptProvider } from './context/PromptContext';
import Layout from './components/Layout';
import { LanguageProvider } from './i18n/LanguageContext';

function App() {
  return (
    <LanguageProvider><PromptProvider><Layout /></PromptProvider></LanguageProvider>
  );
}

export default App;

