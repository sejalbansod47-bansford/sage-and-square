import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { GitHubRepositoryPicker } from './GitHubRepositoryPicker'

const installUrl = 'https://github.com/apps/sage-and-square-sejal/installations/new'
const props = { installUrl, selectedRepo: '', saving: false, onSelect: vi.fn(), onOpen: vi.fn(), onRefresh: vi.fn() }

it('offers another installation and refresh even when the picker already has a repository', () => {
  const html = renderToStaticMarkup(<GitHubRepositoryPicker {...props} repositories={[{ owner: 'studio', repo: 'existing-art' }]} />)
  expect(html).toContain('<option value="studio/existing-art">studio/existing-art</option>')
  expect(html).toContain(`href="${installUrl}" target="_blank" rel="noreferrer"`)
  expect(html).toContain('Add another repo on GitHub')
  expect(html).toContain('<button type="button">Refresh list</button>')
})

it('retains installation and recheck actions when no repositories are listed', () => {
  const html = renderToStaticMarkup(<GitHubRepositoryPicker {...props} repositories={[]} />)
  expect(html).toContain('No writable repositories found.')
  expect(html).toContain(`href="${installUrl}"`)
  expect(html).toContain('Install the GitHub App')
  expect(html).toContain('<button type="button">Check again</button>')
})
