import { repoKey, type ArtRepository } from './github'

type Props = {
  repositories: ArtRepository[]
  selectedRepo: string
  saving: boolean
  installUrl: string
  onSelect: (repo: string) => void
  onOpen: () => void
  onRefresh: () => void
}

export function GitHubRepositoryPicker({ repositories, selectedRepo, saving, installUrl, onSelect, onOpen, onRefresh }: Props) {
  const hasRepositories = repositories.length > 0
  return <>
    {hasRepositories ? <>
      <label>Art repository<select value={selectedRepo} disabled={saving} onChange={event => onSelect(event.target.value)}>
        <option value="">Choose a repository</option>
        {repositories.map(repo => <option key={repoKey(repo)} value={repoKey(repo)}>{repo.owner}/{repo.repo}</option>)}
      </select></label>
      <button type="button" className="primary" disabled={!selectedRepo || saving} onClick={onOpen}>{saving ? 'Checking…' : 'Open repository'}</button>
    </> : !saving && <p>No writable repositories found. Install the GitHub App and give it access to just your art repository, then check again here.</p>}
    {!saving && <>
      <a className="github-action" href={installUrl} target="_blank" rel="noreferrer">{hasRepositories ? 'Add another repo on GitHub' : 'Install the GitHub App'} ↗</a>
      <button type="button" onClick={onRefresh}>{hasRepositories ? 'Refresh list' : 'Check again'}</button>
    </>}
  </>
}
