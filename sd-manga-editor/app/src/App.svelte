<script lang="ts">
  import { onDestroy } from 'svelte'

  type ProjectAsset = {
    storedName: string
    originalName: string
    mimeType: string
    size: number
  }

  type DemoProject = {
    format: 'sd-manga-editor-fsa-demo'
    version: 1
    title: string
    createdAt: string
    assets: ProjectAsset[]
  }

  function isProjectAsset(value: unknown): value is ProjectAsset {
    return (
      typeof value === 'object' &&
      value !== null &&
      'storedName' in value &&
      typeof value.storedName === 'string' &&
      'originalName' in value &&
      typeof value.originalName === 'string' &&
      'mimeType' in value &&
      typeof value.mimeType === 'string' &&
      'size' in value &&
      typeof value.size === 'number'
    )
  }

  function isDemoProject(value: unknown): value is DemoProject {
    return (
      typeof value === 'object' &&
      value !== null &&
      'format' in value &&
      value.format === 'sd-manga-editor-fsa-demo' &&
      'version' in value &&
      value.version === 1 &&
      'title' in value &&
      typeof value.title === 'string' &&
      'createdAt' in value &&
      typeof value.createdAt === 'string' &&
      'assets' in value &&
      Array.isArray(value.assets) &&
      value.assets.every(isProjectAsset)
    )
  }

  let parentDirectory = $state<FileSystemDirectoryHandle | null>(null)
  let projectDirectory = $state<FileSystemDirectoryHandle | null>(null)
  let project = $state<DemoProject | null>(null)
  let projectTitle = $state('')
  let previewUrl = $state<string | null>(null)
  let busy = $state(false)
  let status = $state('选择一个专门用于演示的空目录；应用只会在其中创建一个新的演示子目录。')
  let statusKind = $state<'info' | 'success' | 'error'>('info')

  const supportsDirectoryPicker =
    typeof window !== 'undefined' && 'showDirectoryPicker' in window

  function setStatus(message: string, kind: 'info' | 'success' | 'error' = 'info') {
    status = message
    statusKind = kind
  }

  function describeError(error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return '已取消目录选择。没有创建或修改任何文件。'
    }
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      return '浏览器未授予所需的目录读写权限。请重新选择目录并授权。'
    }
    return error instanceof Error ? error.message : '发生未知文件系统错误。'
  }

  async function chooseParentDirectory() {
    if (!window.isSecureContext) {
      setStatus('当前页面不是安全上下文。请通过 http://localhost 或 HTTPS 打开。', 'error')
      return
    }
    if (!window.showDirectoryPicker) {
      setStatus('此浏览器没有提供 showDirectoryPicker()，无法使用目录读写演示。', 'error')
      return
    }

    busy = true
    try {
      parentDirectory = await window.showDirectoryPicker({ mode: 'readwrite' })
      projectDirectory = null
      project = null
      projectTitle = ''
      clearPreview()
      setStatus(`已授权访问「${parentDirectory.name}」。尚未写入文件。`, 'success')
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === 'AbortError'
      setStatus(describeError(error), cancelled ? 'info' : 'error')
    } finally {
      busy = false
    }
  }

  async function writeFile(directory: FileSystemDirectoryHandle, name: string, data: string | Blob) {
    const file = await directory.getFileHandle(name, { create: true })
    const writable = await file.createWritable()
    await writable.write(data)
    await writable.close()
  }

  async function createDemoProject() {
    if (!parentDirectory) return
    busy = true
    try {
      const demoFolderName = `sd-manga-editor-demo-${crypto.randomUUID().slice(0, 8)}`
      projectDirectory = await parentDirectory.getDirectoryHandle(demoFolderName, { create: true })
      project = {
        format: 'sd-manga-editor-fsa-demo',
        version: 1,
        title: '我的演示漫画项目',
        createdAt: new Date().toISOString(),
        assets: [],
      }
      projectTitle = project.title
      await saveProjectFile()
      await loadProjectFromDisk()
      setStatus(`演示项目已创建并从磁盘读回：${parentDirectory.name}/${demoFolderName}/project.json`, 'success')
    } catch (error) {
      setStatus(`创建失败：${describeError(error)}`, 'error')
    } finally {
      busy = false
    }
  }

  async function saveProjectFile() {
    if (!projectDirectory || !project) return
    const nextProject: DemoProject = {
      ...project,
      title: projectTitle.trim() || '未命名项目',
    }
    await writeFile(projectDirectory, 'project.json', `${JSON.stringify(nextProject, null, 2)}\n`)
    project = nextProject
  }

  async function saveProject() {
    if (!projectDirectory || !project) return
    busy = true
    try {
      await saveProjectFile()
      await loadProjectFromDisk()
      setStatus('project.json 已写入项目目录，并重新从磁盘读取验证。', 'success')
    } catch (error) {
      setStatus(`保存失败：${describeError(error)}`, 'error')
    } finally {
      busy = false
    }
  }

  async function loadProjectFromDisk() {
    if (!projectDirectory) return
    const fileHandle = await projectDirectory.getFileHandle('project.json')
    const file = await fileHandle.getFile()
    const parsed: unknown = JSON.parse(await file.text())
    if (!isDemoProject(parsed)) throw new Error('project.json 格式与演示项目不匹配。')
    project = parsed
    projectTitle = parsed.title
    await updatePreview(parsed)
  }

  async function reloadProject() {
    if (!projectDirectory) return
    busy = true
    try {
      await loadProjectFromDisk()
      setStatus('项目及资产清单已从项目目录重新读取。', 'success')
    } catch (error) {
      setStatus(`读取失败：${describeError(error)}`, 'error')
    } finally {
      busy = false
    }
  }

  async function addImageAsset(event: Event) {
    const input = event.currentTarget
    if (!(input instanceof HTMLInputElement)) return
    const image = input.files?.[0]
    input.value = ''
    if (!image || !projectDirectory || !project) return
    if (!image.type.startsWith('image/')) {
      setStatus('请选择图像文件。没有写入任何内容。', 'error')
      return
    }

    busy = true
    try {
      const assetsDirectory = await projectDirectory.getDirectoryHandle('assets', { create: true })
      const safeOriginalName = image.name.replace(/[^\w.-]/g, '_')
      const storedName = `${crypto.randomUUID()}-${safeOriginalName}`
      await writeFile(assetsDirectory, storedName, image)
      project.assets = [
        ...project.assets,
        { storedName, originalName: image.name, mimeType: image.type, size: image.size },
      ]
      await saveProjectFile()
      await loadProjectFromDisk()
      setStatus(`图像已复制到项目目录的 assets/${storedName}，清单也已更新。`, 'success')
    } catch (error) {
      setStatus(`写入图像失败：${describeError(error)}`, 'error')
    } finally {
      busy = false
    }
  }

  async function updatePreview(currentProject: DemoProject) {
    clearPreview()
    const imageAsset = currentProject.assets.find((asset) => asset.mimeType.startsWith('image/'))
    if (!imageAsset || !projectDirectory) return
    const assetsDirectory = await projectDirectory.getDirectoryHandle('assets')
    const fileHandle = await assetsDirectory.getFileHandle(imageAsset.storedName)
    previewUrl = URL.createObjectURL(await fileHandle.getFile())
  }

  function clearPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = null
  }

  onDestroy(clearPreview)
</script>

<svelte:head>
  <meta
    name="description"
    content="在 localhost 上验证浏览器是否能直接读写用户选择的漫画项目目录。"
  />
</svelte:head>

<main class="shell">
  <header class="topbar">
    <a class="brand" href="/" aria-label="SD Manga Editor 演示首页">
      <span class="brand-mark">M</span>
      <span>SD Manga Editor <span class="brand-muted">/ API Lab</span></span>
    </a>
    <div class="environment">
      <span class:available={window.isSecureContext} class="status-dot"></span>
      <span>{window.isSecureContext ? 'Secure context' : 'Insecure context'}</span>
      <code>{window.location.origin}</code>
    </div>
  </header>

  <section class="intro">
    <p class="eyebrow">LOCAL FILE WORKFLOW · NO BACKEND</p>
    <h1>项目文件，<span>直接写进文件夹。</span></h1>
    <p class="lead">
      验证浏览器能否直接打开一个本机目录、创建项目文件、保存图片资产，再从磁盘读回来。
      所有操作都由你点击触发；演示不会扫描或改写所选目录里的现有文件。
    </p>
    <div class="feature-chips">
      <span>用户授权目录</span>
      <span>project.json</span>
      <span>assets/ 图片资源</span>
      <span>读回校验</span>
    </div>
  </section>

  <section class="workspace" aria-label="File System Access 演示">
    <div class="steps">
      <article class:complete={parentDirectory !== null} class="step-card">
        <div class="step-number">01</div>
        <div class="step-copy">
          <h2>授权一个父目录</h2>
          <p>建议新建一个空的临时文件夹。应用只会在其中创建唯一命名的演示子目录。</p>
          {#if parentDirectory}
            <div class="selected-path"><span class="folder-icon">▰</span>{parentDirectory.name}</div>
          {/if}
        </div>
        <button class="button button-secondary" onclick={chooseParentDirectory} disabled={busy || !supportsDirectoryPicker}>
          {parentDirectory ? '重新选择' : '选择目录'}
        </button>
      </article>

      <article class:complete={projectDirectory !== null} class="step-card">
        <div class="step-number">02</div>
        <div class="step-copy">
          <h2>创建演示项目</h2>
          <p>在刚授权的父目录下创建独立子文件夹，并写入一份 project.json。</p>
          {#if projectDirectory}
            <div class="selected-path"><span class="folder-icon">▰</span>{projectDirectory.name}/project.json</div>
          {/if}
        </div>
        <button class="button button-primary" onclick={createDemoProject} disabled={busy || !parentDirectory}>
          创建演示项目
        </button>
      </article>
    </div>

    {#if !supportsDirectoryPicker}
      <div class="notice warning">
        <strong>当前浏览器不支持目录选择 API。</strong>
        <span>请使用支持 File System Access API 的 Chromium 浏览器，并通过 localhost 打开。</span>
      </div>
    {/if}

    <div class="status-message" class:error={statusKind === 'error'} class:success={statusKind === 'success'} aria-live="polite">
      <span class="status-icon">{statusKind === 'error' ? '!' : statusKind === 'success' ? '✓' : 'i'}</span>
      <span>{status}</span>
    </div>

    {#if project}
      <section class="project-panel">
        <div class="panel-heading">
          <div>
            <p class="eyebrow">OPEN PROJECT DIRECTORY</p>
            <h2>项目已连接</h2>
          </div>
          <button class="button button-quiet" onclick={reloadProject} disabled={busy}>从磁盘重新读取</button>
        </div>

        <label class="field-label" for="project-title">项目名称 <span>保存到 project.json</span></label>
        <div class="save-row">
          <input id="project-title" bind:value={projectTitle} maxlength="120" disabled={busy} />
          <button class="button button-primary" onclick={saveProject} disabled={busy}>保存项目</button>
        </div>

        <div class="asset-heading">
          <div>
            <h3>项目资产</h3>
            <p>{project.assets.length} 个图像文件记录在 project.json 中</p>
          </div>
          <label class="button button-secondary" class:disabled={busy}>
            + 添加图像
            <input
              class="visually-hidden"
              type="file"
              accept="image/*"
              onchange={addImageAsset}
              disabled={busy}
              aria-label="选择要写入项目目录的图像"
            />
          </label>
        </div>

        {#if project.assets.length}
          <div class="asset-list">
            {#each project.assets as asset (asset.storedName)}
              <div class="asset-row">
                <span class="asset-type">IMG</span>
                <div class="asset-copy">
                  <strong>{asset.originalName}</strong>
                  <code>assets/{asset.storedName}</code>
                </div>
                <span class="asset-size">{(asset.size / 1024).toFixed(1)} KB</span>
              </div>
            {/each}
          </div>
          {#if previewUrl}
            <div class="preview-wrap">
              <img src={previewUrl} alt="从项目目录重新读取的图像资产" />
              <span>PREVIEW READ FROM DISK</span>
            </div>
          {/if}
        {:else}
          <div class="empty-assets">
            <span class="empty-icon">▧</span>
            <span>还没有资产。添加一张图像，演示会将原始文件写入项目目录的 assets/ 子目录。</span>
          </div>
        {/if}

        <div class="directory-layout" aria-label="演示项目目录结构">
          <div class="directory-tree">
            <p class="eyebrow">ON DISK</p>
            <code>{projectDirectory?.name}/</code>
            <div class="tree-child"><span>├─</span><code>project.json</code><small>项目描述、资产清单</small></div>
            {#if project.assets.length}
              <div class="tree-child"><span>└─</span><code>assets/</code></div>
              {#each project.assets as asset}
                <div class="tree-grandchild"><code>{asset.storedName}</code></div>
              {/each}
            {:else}
              <div class="tree-child tree-muted"><span>└─</span><code>assets/</code><small>添加图像后创建</small></div>
            {/if}
          </div>
          <div class="proof-card">
            <span class="proof-check">✓</span>
            <div>
              <strong>没有 IndexedDB</strong>
              <p>目录句柄只存在本次页面会话的内存里。刷新后重新授权；项目文件和图像都只写入所选目录。</p>
            </div>
          </div>
        </div>
      </section>
    {/if}
  </section>

  <footer>
    <span>Prototype · 原生 File System Access API</span>
    <span>Explicit permission · User-selected directory only</span>
  </footer>
</main>
