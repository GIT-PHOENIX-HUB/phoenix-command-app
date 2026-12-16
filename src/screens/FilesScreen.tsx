import React, { useState } from 'react';
import { ArrowLeft, ChevronRight, File, Folder } from 'lucide-react';
import type { FileRoot } from '../api/contracts.ts';
import { gateway } from '../api/gateway.ts';
import { Button, Card, Choice, Field, ReadProblem } from '../components/ui';
import type { Auth } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { useReading } from '../state/browser.ts';

const sizeText = (bytes: number | null): string => {
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

interface Spot {
  root: FileRoot;
  path: string;
}

const FilesScreen: React.FC<{ getToken: Auth['getToken'] }> = ({ getToken }) => {
  const { t } = useLanguage();
  const [spot, setSpot] = useState<Spot>({ root: 'phoenix_home', path: '' });
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="screen">
      <h1>{t('files.title')}</h1>
      <p className="lead">{t('files.jobPlans')}</p>
      <Choice<FileRoot>
        label={t('files.roots')}
        value={spot.root}
        onChange={(root) => { setSpot({ root, path: '' }); setOpen(null); }}
        options={[
          { value: 'phoenix_home', label: t('files.root.phoenix_home') },
          { value: 'memory', label: t('files.root.memory') },
        ]}
      />
      {open === null
        ? (
          <FolderView
            key={`${spot.root}:${spot.path}`}
            spot={spot}
            getToken={getToken}
            onFolder={(path) => setSpot({ ...spot, path })}
            onFile={setOpen}
          />
        )
        : <FileView root={spot.root} path={open} getToken={getToken} onBack={() => setOpen(null)} />}
    </div>
  );
};

const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
const nameOf = (path: string) => path.split('/').at(-1) ?? '';

const BackLabel: React.FC<{ from: string }> = ({ from }) => {
  const { t } = useLanguage();
  const folder = nameOf(parentOf(from));
  return <>{folder ? t('files.up', { folder }) : t('files.toStart')}</>;
};

const FolderView: React.FC<{
  spot: Spot;
  getToken: Auth['getToken'];
  onFolder: (path: string) => void;
  onFile: (path: string) => void;
}> = ({ spot, getToken, onFolder, onFile }) => {
  const { t } = useLanguage();
  const [find, setFind] = useState('');
  const [reading, reload] = useReading(
    async () => gateway.files(spot.root, spot.path, await getToken()),
    [spot.root, spot.path],
  );
  const shown = reading.status === 'ready'
    ? reading.data.filter((entry) => entry.name.toLowerCase().includes(find.trim().toLowerCase()))
    : [];

  return (
    <Card title={spot.path ? nameOf(spot.path) : undefined}>
      {spot.path && (
        <Button look="quiet" onClick={() => onFolder(parentOf(spot.path))}>
          <ArrowLeft size={18} aria-hidden="true" /> <BackLabel from={spot.path} />
        </Button>
      )}
      {reading.status === 'loading' && <p className="help">{t('files.loading')}</p>}
      {reading.status === 'problem' && <ReadProblem problem={reading.problem} onRetry={reload} />}
      {reading.status === 'ready' && reading.data.length === 0 && <p>{t('files.empty')}</p>}
      {reading.status === 'ready' && reading.data.length > 0 && (
        <>
          <Field label={t('files.find')}>
            {(ids) => <input {...ids} type="search" value={find} onChange={(event) => setFind(event.target.value)} />}
          </Field>
          {shown.length === 0 && <p>{t('files.noMatch')}</p>}
          <ul className="file-rows">
            {shown.map((entry) => (
              <li key={entry.path || entry.name}>
                <button type="button" onClick={() => (entry.folder ? onFolder(entry.path) : onFile(entry.path))}>
                  {entry.folder ? <Folder size={22} aria-hidden="true" /> : <File size={22} aria-hidden="true" />}
                  <span className="file-name">{entry.name}</span>
                  <span className="help">{sizeText(entry.size)}</span>
                  {entry.folder && <ChevronRight size={20} aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
};

const FileView: React.FC<{ root: FileRoot; path: string; getToken: Auth['getToken']; onBack: () => void }> = ({
  root, path, getToken, onBack,
}) => {
  const { t } = useLanguage();
  const [reading, reload] = useReading(async () => gateway.file(root, path, await getToken()), [root, path]);
  return (
    <Card title={nameOf(path)}>
      <Button look="quiet" onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" /> <BackLabel from={path} />
      </Button>
      {reading.status === 'loading' && <p className="help">{t('files.opening')}</p>}
      {reading.status === 'problem' && <ReadProblem problem={reading.problem} onRetry={reload} />}
      {reading.status === 'ready' && (
        reading.data.content === null
          ? <p>{t('files.noText')}</p>
          : <pre className="file-text" tabIndex={0}>{reading.data.content}</pre>
      )}
    </Card>
  );
};

export default FilesScreen;
