import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { newProject, type Project } from './art'
import { Editor } from './Editor'
import { importPiskel } from './formats'
import { gitHubSetupLinks, listArt, listInstalledRepositories, openArt, parseGitHubRepo, pushArt, repoKey, resolveGitHubLink, verifyLink, type ArtRepository, type GalleryItem, type GitHubSettings } from './github'
import { createGitHubTokenSource, exchangeGitHubCode, gitHubAuthorizeUrl, oauthConfig, takeGitHubCallback, type OAuthTokens } from './oauth'
import { clearDraft, readDraft, readLocal, writeDraft, writeLocal } from './storage'
import './styles.css'

const emptySettings: GitHubSettings = { owner: '', repo: '', token: '' }
const signInConfig = oauthConfig(window.location.origin)
type Workspace = { current: Project; pushed?: Project }

function readGitHubSettings(): GitHubSettings {
  const saved = readLocal<Partial<GitHubSettings>>('github', emptySettings)
  const oauth = saved.oauth
  return {
    owner: typeof saved?.owner === 'string' ? saved.owner : '',
    repo: typeof saved?.repo === 'string' ? saved.repo : '',
    token: typeof saved?.token === 'string' ? saved.token : '',
    ...(oauth && typeof oauth.id === 'string' && typeof oauth.refreshToken === 'string' &&
      Number.isFinite(oauth.expiresAt) && Number.isFinite(oauth.refreshExpiresAt) ? { oauth } : {}),
  }
}

function getOAuthTokens() {
  const { token, oauth } = readGitHubSettings()
  if (token && oauth) return { token, oauth }
}

function App() {
  const [gallery, setGallery] = useState<GalleryItem[]>([])
  const [galleryState, setGalleryState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [galleryError, setGalleryError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [workspace, setWorkspace] = useState<Workspace>()
  const openWorkspace = useRef<Workspace>(undefined)
  const [booting, setBooting] = useState(true)
  const [status, setStatus] = useState<{ text: string; url?: string; error?: boolean }>()
  const [settings, setSettings] = useState<GitHubSettings>(readGitHubSettings)
  const connection = useMemo(() => {
    if (!signInConfig || !settings.oauth) return settings
    const getToken = createGitHubTokenSource(signInConfig, { token: settings.token, oauth: settings.oauth }, getOAuthTokens,
      next => writeLocal('github', { ...readGitHubSettings(), ...next }))
    return { ...settings, getToken }
  }, [settings])
  const [pushing, setPushing] = useState(false)
  const [opening, setOpening] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authRepo, setAuthRepo] = useState('sage-art')
  const [authOwner, setAuthOwner] = useState('')
  const [authToken, setAuthToken] = useState('')
  const [oauthChoice, setOAuthChoice] = useState<{ tokens: OAuthTokens; repositories: ArtRepository[] }>()
  const [selectedRepo, setSelectedRepo] = useState('')
  const repoFromInput = parseGitHubRepo(authRepo)
  const authRepoName = repoFromInput?.repo ?? authRepo.trim()
  const authLinks = gitHubSetupLinks(authRepoName, repoFromInput?.owner ?? authOwner.trim())
  const [pendingLink, setPendingLink] = useState<GitHubSettings | null>(null)
  const createDialog = useRef<HTMLDialogElement>(null)
  const authDialog = useRef<HTMLDialogElement>(null)
  const authAdvanced = useRef<HTMLDetailsElement>(null)
  const patDisclosure = useRef<HTMLDetailsElement>(null)
  const leavingForGitHub = useRef(false)
  const handledCallback = useRef(false)
  const aboutDialog = useRef<HTMLDialogElement>(null)
  const discardDialog = useRef<HTMLDialogElement>(null)
  const project = workspace?.current
  const dirty = Boolean(workspace && project !== workspace.pushed)
  const linked = Boolean(settings.token)
  const ready = linked && !booting && !opening
  const report = useCallback((text: string) => setStatus({ text, error: true }), [])

  function showWorkspace(next?: Workspace) {
    openWorkspace.current = next
    setWorkspace(next)
  }

  useEffect(() => {
    const savedLink = readGitHubSettings()
    readDraft().then(draft => {
      if (!draft || !savedLink.token || draft.repository !== repoKey(savedLink)) return
      showWorkspace({ current: draft.project })
      setStatus({ text: 'Your unpushed draft was restored.' })
    })
      .catch(() => report('Could not open the local draft storage. GitHub projects are unaffected.'))
      .finally(() => setBooting(false))
  }, [report])

  useEffect(() => {
    if (booting || !signInConfig || handledCallback.current) return
    handledCallback.current = true
    const config = signInConfig
    async function finishSignIn() {
      try {
        const grant = takeGitHubCallback(new URL(window.location.href), sessionStorage, url => history.replaceState(history.state, '', url))
        if (!grant) return
        openAuthDialog()
        setSavingSettings(true)
        const tokens = await exchangeGitHubCode(config, grant)
        await loadRepositories(tokens)
      } catch (error) {
        if (!authDialog.current?.open) openAuthDialog()
        setAuthError(error instanceof Error ? error.message : 'Could not sign in to GitHub.')
      } finally { setSavingSettings(false) }
    }
    void finishSignIn()
  }, [booting])

  useEffect(() => {
    if (!connection.token) return
    const controller = new AbortController()
    setGalleryState('loading')
    listArt(connection, controller.signal).then(items => {
      if (controller.signal.aborted) return
      setGallery(items)
      setGalleryState('ready')
    }).catch(error => {
      if (controller.signal.aborted) return
      setGalleryState('error')
      setGalleryError(error instanceof Error ? error.message : 'Could not open the GitHub gallery.')
    })
    return () => controller.abort()
  }, [connection, refresh])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      if (!leavingForGitHub.current) { event.preventDefault(); event.returnValue = true }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const updateDraft = useCallback((next: Workspace) => {
    showWorkspace(next)
    const writing = next.current === next.pushed
      ? clearDraft()
      : writeDraft({ repository: repoKey(settings), project: next.current })
    return writing.catch(() => report('Could not update the draft on this iPad. Push to GitHub or export before leaving.'))
  }, [settings, report])

  const edit = useCallback((item: Project) => {
    const current = openWorkspace.current
    if (current && current.current !== item) void updateDraft({ ...current, current: item })
  }, [updateDraft])

  function toGallery() {
    if (pushing || opening) return
    const open = openWorkspace.current
    if (!open) return
    if (open.current !== open.pushed) discardDialog.current!.showModal()
    else showWorkspace()
  }

  async function discard() {
    try {
      await clearDraft()
      showWorkspace()
      setStatus(undefined)
    } catch { report('Could not discard this draft. Your drawing is still open.') }
    discardDialog.current!.close()
  }

  async function open(item: GalleryItem) {
    setOpening(true)
    setStatus({ text: 'Opening project from GitHub…' })
    try {
      const current = await openArt(connection, item)
      showWorkspace({ current, pushed: current })
      setStatus(undefined)
    } catch (error) { report(error instanceof Error ? error.message : 'Could not open this project.') }
    finally { setOpening(false) }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const item = newProject(String(values.get('name')).trim() || 'Untitled', Number(values.get('width')), Number(values.get('height')))
    setStatus(undefined)
    void updateDraft({ current: item })
    createDialog.current!.close()
    event.currentTarget.reset()
  }

  function openAuthDialog() {
    setAuthError('')
    setPendingLink(null)
    setAuthRepo(settings.repo || 'sage-art')
    setAuthOwner(settings.owner)
    setAuthToken(settings.oauth ? '' : settings.token)
    if (signInConfig && patDisclosure.current) patDisclosure.current.open = false
    if (authAdvanced.current) authAdvanced.current.open = Boolean(settings.owner)
    authDialog.current!.showModal()
  }

  function closeAuthDialog() {
    setAuthError('')
    setPendingLink(null)
    setOAuthChoice(undefined)
    authDialog.current!.close()
  }

  async function signIn() {
    if (!signInConfig) return
    setAuthError('')
    setSavingSettings(true)
    try {
      const current = openWorkspace.current
      if (current && current.current !== current.pushed) {
        await writeDraft({ repository: repoKey(settings), project: current.current })
      }
      const url = await gitHubAuthorizeUrl(signInConfig, sessionStorage)
      leavingForGitHub.current = true
      window.location.assign(url)
    } catch {
      leavingForGitHub.current = false
      setAuthError('Could not start GitHub sign-in. Your drawing is still open; try again or export a backup.')
      setSavingSettings(false)
    }
  }

  async function loadRepositories(tokens: OAuthTokens) {
    setOAuthChoice({ tokens, repositories: [] })
    const repositories = await listInstalledRepositories(tokens.token)
    setSelectedRepo(repositories.some(repo => repoKey(repo) === repoKey(settings)) ? repoKey(settings) : '')
    setOAuthChoice({ tokens, repositories })
  }

  async function reloadRepositories() {
    if (!oauthChoice) return
    setAuthError('')
    setSavingSettings(true)
    try { await loadRepositories(oauthChoice.tokens) }
    catch (error) { setAuthError(error instanceof Error ? error.message : 'Could not load GitHub repositories.') }
    finally { setSavingSettings(false) }
  }

  async function linkSelectedRepository() {
    const repo = oauthChoice?.repositories.find(item => repoKey(item) === selectedRepo)
    if (!oauthChoice || !repo) return
    setAuthError('')
    setSavingSettings(true)
    const next = { ...repo, ...oauthChoice.tokens }
    try {
      await verifyLink(next)
      await confirmLink(next)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Could not verify the GitHub repository.')
      setSavingSettings(false)
    }
  }

  async function link(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAuthError('')
    setPendingLink(null)
    setSavingSettings(true)
    let next: GitHubSettings
    try {
      next = await resolveGitHubLink({ owner: authOwner.trim(), repo: authRepo.trim(), token: authToken.trim() })
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Could not verify the GitHub repository.')
      setSavingSettings(false)
      return
    }
    await confirmLink(next)
  }

  async function confirmLink(next: GitHubSettings) {
    const switching = repoKey(next) !== repoKey(settings)
    if (switching && dirty) {
      setPendingLink(next)
      setSavingSettings(false)
      return
    }
    await applyLink(next)
  }

  function requestUnlink() {
    setAuthError('')
    if (dirty) { setPendingLink(emptySettings); return }
    void applyLink(emptySettings)
  }

  async function applyLink(next: GitHubSettings) {
    const switching = !next.token || repoKey(next) !== repoKey(settings)
    setSavingSettings(true)
    try {
      if (switching && openWorkspace.current) {
        if (dirty) await clearDraft()
        showWorkspace()
      }
      writeLocal('github', next)
      setGallery([])
      setSettings(next)
      setStatus({ text: next.token ? 'GitHub repository linked on this device.' : 'GitHub link removed from this device.' })
      closeAuthDialog()
    } catch { setAuthError('Could not save GitHub settings on this device.') }
    finally { setSavingSettings(false) }
  }

  async function push() {
    const sending = openWorkspace.current
    if (!sending || sending.current === sending.pushed) return
    setPushing(true)
    setStatus({ text: 'Pushing this drawing to GitHub…' })
    try {
      const result = await pushArt(connection, sending.current)
      const current = openWorkspace.current!.current
      setStatus({ text: current !== sending.current ? 'Drawing pushed. Newer edits are still in your draft.' : result.changed ? 'Drawing saved to GitHub.' : 'Drawing is already up to date.', url: result.url })
      await updateDraft({ current, pushed: sending.current })
      setRefresh(count => count + 1)
    } catch (error) { report(error instanceof Error ? error.message : 'GitHub push failed.') }
    finally { setPushing(false) }
  }

  return <div className="app">
    <header className="topbar">
      <button className="brand" onClick={toGallery} aria-label="Sage & Square project gallery">
        <img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" /><span>Sage &amp; Square</span>
      </button>
      <nav className="row" aria-label="Studio">
        {project && <button onClick={toGallery} disabled={pushing}>Projects</button>}
        <button onClick={openAuthDialog} disabled={booting || opening || pushing}>{linked ? 'GitHub settings' : 'Link GitHub'}</button>
        {linked && project && <button className="primary" onClick={push} disabled={pushing || !dirty}>{pushing ? 'Pushing…' : 'Push'}</button>}
        <button aria-label="Help and installation" onClick={() => aboutDialog.current!.showModal()}>?</button>
      </nav>
    </header>
    {status && <div className={'status' + (status.error ? ' error' : '')} role={status.error ? 'alert' : 'status'}>
      <span>{status.text} {status.url && <a href={status.url} target="_blank" rel="noreferrer">View on GitHub ↗</a>}</span>
      <button aria-label="Dismiss notification" onClick={() => setStatus(undefined)}>×</button>
    </div>}
    {dirty && <div className="draft-notice">Unpushed changes · Only this draft is kept on this device. Push to save it to GitHub.</div>}
    {project ? <Editor key={project.id} initial={project} onChange={edit} error={report} /> : <main className="gallery">
      <section className="intro">
        <small>YOUR OFFLINE PIXEL STUDIO</small>
        <h1>Little squares.<br />Big ideas.</h1>
        <p>Draw and animate on your iPad. Push to GitHub to save each drawing to your gallery.</p>
        <div className="row">
          {!linked ? <button className="primary" disabled={booting} onClick={openAuthDialog}>Link your art repository</button> : <>
          <button className="primary" disabled={!ready} onClick={() => createDialog.current!.showModal()}>+ New project</button>
          <label className={'file-button' + (!ready ? ' disabled' : '')}>Import Piskel<input type="file" accept=".piskel,.json" disabled={!ready} onChange={async event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (!file) return
            setOpening(true)
            setStatus(undefined)
            try { await updateDraft({ current: await importPiskel(await file.text()) }) }
            catch (error) { report(error instanceof Error ? error.message : 'Could not import the Piskel file.') }
            finally { setOpening(false) }
          }} /></label>
          </>}
        </div>
      </section>
      <section aria-label="Saved projects">
        <div className="section-title"><h2>Your GitHub projects</h2>
          {linked && <button onClick={() => { setStatus(undefined); setRefresh(count => count + 1) }} disabled={galleryState === 'loading' || opening}>Refresh</button>}
        </div>
        <div className="project-grid">{gallery.map(item => <article key={item.id} className="project-card panel">
          <button className="project-open" disabled={!ready || galleryState === 'loading'} onClick={() => open(item)}>
            <div className="project-thumbnail checker"><img src={item.thumbnail} alt="" /></div>
            <strong>{item.name}</strong>{item.width && item.height && <small>{item.width} × {item.height} px</small>}
          </button>
        </article>)}</div>
        {!linked ? <p className="empty">Link a GitHub art repository to start drawing and see your saved projects.</p>
          : galleryState === 'loading' ? <p className="empty">Loading your GitHub gallery…</p>
          : galleryState === 'error' ? <p className="empty" role="alert">The gallery is unavailable. Connect to GitHub and try Refresh. {galleryError}</p>
          : !gallery.length && <p className="empty">No saved projects yet. Create or import a drawing, then Push to add it here.</p>}
      </section>
    </main>}

    <dialog ref={createDialog} aria-labelledby="new-heading">
      <form onSubmit={create}>
        <h2 id="new-heading">New project</h2>
        <label>Name<input name="name" placeholder="Untitled" maxLength={120} autoFocus /></label>
        <div className="row dimensions">
          <label>Width <input name="width" type="number" min="8" max="256" defaultValue="32" required /></label>
          <label>Height <input name="height" type="number" min="8" max="256" defaultValue="32" required /></label>
        </div>
        <div className="row"><button className="primary" type="submit">Create canvas</button><button type="button" onClick={() => createDialog.current!.close()}>Cancel</button></div>
      </form>
    </dialog>
    <dialog className="github-dialog" ref={authDialog} aria-labelledby="github-heading" onCancel={event => { event.preventDefault(); if (!savingSettings) closeAuthDialog() }}>
      <form onSubmit={link} onInput={() => { if (pendingLink) setPendingLink(null) }} autoComplete="off">
        <h2 id="github-heading">Link your GitHub art repository</h2>
        {signInConfig && <>
          <p>GitHub stores your finished art. Sign in on each device, then choose the same repository to open your saved projects. No token to copy.</p>
          {!oauthChoice && <button type="button" className="primary" disabled={savingSettings} onClick={signIn}>{savingSettings ? 'Connecting to GitHub…' : 'Sign in with GitHub'}</button>}
          {oauthChoice && !pendingLink && (oauthChoice.repositories.length ? <>
            <label>Art repository<select value={selectedRepo} disabled={savingSettings} onChange={event => setSelectedRepo(event.target.value)}>
              <option value="">Choose a repository</option>
              {oauthChoice.repositories.map(repo => <option key={repoKey(repo)} value={repoKey(repo)}>{repo.owner}/{repo.repo}</option>)}
            </select></label>
            <button type="button" className="primary" disabled={!selectedRepo || savingSettings} onClick={linkSelectedRepository}>{savingSettings ? 'Checking…' : 'Open repository'}</button>
          </> : !savingSettings && <>
            <p>No writable repositories found. Install the GitHub App and give it access to just your art repository, then check again here.</p>
            <a className="github-action" href={signInConfig.install} target="_blank" rel="noreferrer">Install the GitHub App ↗</a>
            <button type="button" onClick={reloadRepositories}>Check again</button>
          </>)}
        </>}
        <details ref={patDisclosure} open={signInConfig ? undefined : true}>
          <summary className="github-token-summary" hidden={!signInConfig}>Use a token instead</summary>
          <div className="github-token-fields">
            <p>{!signInConfig && 'GitHub stores your finished art. '}A fine-grained token lets Sage &amp; Square read and save it in just the repository you choose.</p>
            <section className="github-step" aria-labelledby="github-step-repo">
              <h3 id="github-step-repo">1. Create an art repository</h3>
              <label>Art repository<input name="repo" value={authRepo} onChange={event => setAuthRepo(event.target.value)} autoCapitalize="none" spellCheck={false} disabled={savingSettings} required /></label>
              <a className="github-action" href={authLinks.createRepo} target="_blank" rel="noreferrer">Create art repo on GitHub <span aria-hidden="true">↗</span></a>
              <p>On GitHub, keep it private and tick <strong>Add a README</strong>. Already have one? Enter its name, <strong>owner/repo</strong>, or GitHub URL and skip to step 2.</p>
            </section>
            <section className="github-step" aria-labelledby="github-step-token">
              <h3 id="github-step-token">2. Get an access token</h3>
              <a className="github-action" href={authLinks.createToken} target="_blank" rel="noreferrer">Get token on GitHub <span aria-hidden="true">↗</span></a>
              <p>The button opens the token form directly with some fields filled in. To find it yourself on GitHub: profile picture → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.</p>
              <p>Choose <strong>Only select repositories</strong>, select <strong>{authRepoName || 'your art repository'}</strong>, and confirm <strong>Contents: Read and write</strong>. Select <strong>Generate token</strong> and copy it.</p>
            </section>
            <section className="github-step" aria-labelledby="github-step-link">
              <h3 id="github-step-link">3. Paste the token and save</h3>
              <label>Fine-grained token<input name="token" type="password" value={authToken} onChange={event => setAuthToken(event.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} disabled={savingSettings} required /></label>
              <p>If no owner is entered, we detect your GitHub username when you save. The token stays in this browser and is sent only to GitHub.</p>
              <details ref={authAdvanced}>
                <summary>Advanced options</summary>
                <label>GitHub owner (optional)<input name="owner" value={repoFromInput?.owner ?? authOwner} onChange={event => setAuthOwner(event.target.value)} autoCapitalize="none" spellCheck={false} disabled={savingSettings || Boolean(repoFromInput)} /></label>
                <p>{repoFromInput ? 'The owner comes from the Art repository field above.' : 'Enter the organization name if it owns the repository. Clear this field to use the GitHub username from your token.'}</p>
              </details>
            </section>
            {signInConfig && !pendingLink && <button type="submit" className="primary" disabled={savingSettings}>{savingSettings ? 'Checking…' : 'Save link'}</button>}
          </div>
        </details>
        {authError && <p className="dialog-error" role="alert">{authError}</p>}
        {pendingLink ? <div className="dialog-confirm" role="alert">
          <p>{pendingLink.token ? 'This drawing has not been pushed. Switching repositories will discard the draft on this iPad.' : 'This drawing has not been pushed. Unlinking GitHub will discard the draft on this iPad.'}</p>
          <div className="row">
            <button type="button" className="primary" disabled={savingSettings} onClick={() => void applyLink(pendingLink)}>{pendingLink.token ? 'Discard draft & switch' : 'Discard draft & unlink'}</button>
            <button type="button" disabled={savingSettings} onClick={() => setPendingLink(null)}>Keep drawing</button>
          </div>
        </div> : <>
          <div className="row">
            {!signInConfig && <button type="submit" className="primary" disabled={savingSettings}>{savingSettings ? 'Checking…' : 'Save link'}</button>}
            <button type="button" disabled={savingSettings} onClick={closeAuthDialog}>Cancel</button>
            {linked && <button type="button" disabled={savingSettings} onClick={requestUnlink}>Unlink</button>}
          </div>
        </>}
      </form>
    </dialog>
    <dialog ref={aboutDialog} aria-labelledby="help-heading">
      <h2 id="help-heading">Using Sage &amp; Square</h2>
      <ul>
        <li>Draw with Apple Pencil or a mouse. Enable Pencil pressure in Canvas options for a thicker stroke.</li>
        <li>Pinch with two fingers to zoom; drag with two fingers to pan. Tap with two fingers to undo or three to redo.</li>
        <li>In iPad Safari, choose Share → Add to Home Screen. After the first online load, the editor can open offline. The gallery and Push need GitHub.</li>
        <li>Push saves the current drawing to GitHub. This device keeps only one unpushed draft for recovery after a reload. Export a backup if you need another local copy.</li>
      </ul>
      <button onClick={() => aboutDialog.current!.close()}>Got it</button>
    </dialog>
    <dialog ref={discardDialog} aria-labelledby="discard-heading">
      <h2 id="discard-heading">Discard unpushed changes?</h2>
      <p>Going back to the gallery will remove this draft from the iPad. Push first to keep your changes on GitHub.</p>
      <div className="row"><button onClick={discard}>Discard draft</button><button onClick={() => discardDialog.current!.close()} autoFocus>Keep drawing</button></div>
    </dialog>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
