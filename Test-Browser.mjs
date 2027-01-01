import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {randomUUID, randomBytes} from 'node:crypto'

const chrome = process.env.FG_BROWSER || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync)
assert.ok(chrome, 'Set FG_BROWSER to a Chrome or Edge executable')
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java'
const jar = process.platform === 'win32'
  ? 'backend/target/desktop/fraudguard-1.0.0.jar'
  : 'backend/target/fraudguard-1.0.0.jar'
assert.ok(existsSync(jar), 'Build FraudGuard and run this check from the project root')

async function waitFor(probe, description, timeout = 15_000) {
  const end = Date.now() + timeout
  do {
    const result = await probe()
    if (result) return result
    await sleep(125)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + description)
}

async function stop(process) {
  if (!process || process.exitCode !== null || process.signalCode !== null) return
  const terminated = once(process, 'exit')
  process.kill()
  await terminated
}

const listener = createServer()
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const {port} = listener.address()
await new Promise(resolve => listener.close(resolve))
const origin = 'http://127.0.0.1:' + port
const root = await mkdtemp(join(tmpdir(), 'fraudguard-browser-'))
const desktop = process.argv.includes('--desktop')
const password = desktop ? 'admin' : randomUUID()
let backend, browser, socket
let logs = ''
let browserLogs = ''

try {
  backend = spawn(java, ['-jar', jar], {
    windowsHide: true,
    env: {
      ...process.env, PORT: String(port), BIND_ADDRESS: '127.0.0.1', COOKIE_SECURE: 'false',
      FG_MODE: 'demo', FG_LOCAL_DEMO_LOGIN: String(desktop), FG_AUDIT_KEY: randomBytes(32).toString('base64'), FG_BACKUP_DIR: '',
      DATABASE_URL: desktop ? 'jdbc:h2:file:' + join(root, 'demo') + ';MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE' : 'jdbc:h2:mem:browser;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1',
      DB_USER: 'sa', DB_PASSWORD: '', FG_ALERT_WEBHOOK_URL: '', FG_SEED: String(desktop), FG_LIVE_DEMO: 'true',
      FG_ADMIN_PASSWORD: password, FG_ANALYST_PASSWORD: randomUUID(), FG_REVIEWER_PASSWORD: randomUUID(),
    },
  })
  backend.on('error', error => {logs = error.message})
  for (const output of [backend.stdout, backend.stderr]) {
    output.on('data', buffer => {logs = (logs + buffer.toString()).slice(-4500)})
  }
  browser = spawn(chrome, [
    '--headless', '--mute-audio', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-gpu',
    '--remote-debugging-port=0', '--user-data-dir=' + root, 'about:blank',
  ], {windowsHide: true, stdio: ['ignore', 'ignore', 'pipe']})
  let browserError
  browser.on('error', error => {browserError = error})
  browser.stderr.on('data', buffer => {browserLogs = (browserLogs + buffer.toString()).slice(-3500)})

  const debuggingPort = await waitFor(async () => {
    if (browserError) throw browserError
    if (browser.exitCode !== null) throw new Error('Browser exited during startup')
    const metadata = await readFile(join(root, 'DevToolsActivePort'), 'utf8').catch(() => '')
    const candidate = Number(metadata.split('\n')[0])
    return Number.isInteger(candidate) && candidate > 0 && candidate <= 65535 ? candidate : null
  }, 'Chrome debugging port')
  const targets = await (await fetch('http://127.0.0.1:' + debuggingPort + '/json/list')).json()
  const page = targets.find(target => target.type === 'page')
  assert.ok(page, 'Chrome must have a page target')
  assert.match(page.id, /^[a-fA-F0-9]+$/)
  socket = new WebSocket('ws://127.0.0.1:' + debuggingPort + '/devtools/page/' + page.id)
  await once(socket, 'open')
  const pending = new Map()
  const runtimeErrors = []
  let sequence = 0
  socket.addEventListener('message', message => {
    const event = JSON.parse(message.data)
    if (event.method === 'Runtime.consoleAPICalled' && event.params.type === 'error') runtimeErrors.push('console.error')
    if (event.method === 'Runtime.exceptionThrown') {
      runtimeErrors.push(event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text)
    }
    if (!Number.isSafeInteger(event.id)) return
    const resolve = pending.get(event.id)
    if (typeof resolve === 'function') {
      pending.delete(event.id)
      resolve(event)
    }
  })

  async function send(method, params = {}) {
    const id = ++sequence
    const reply = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id)
        reject(new Error('Chrome did not respond to ' + method))
      }, 35_000)
      pending.set(id, event => {clearTimeout(timeout); resolve(event)})
      socket.send(JSON.stringify({id, method, params}))
    })
    assert.ok(!reply.error, JSON.stringify(reply.error))
    return reply.result
  }

  const run = async expression => {
    const evaluation = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true})
    assert.ok(!evaluation.exceptionDetails, JSON.stringify(evaluation.exceptionDetails))
    return evaluation.result.value
  }
  const invoke = (fn, ...args) => run('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const text = (selector, value) => waitFor(
    () => invoke((selector, value) => [...document.querySelectorAll(selector)]
      .some(element => element.textContent.includes(value)), selector, value),
    value,
  )
  const click = async (selector, value = '') => {
    const clicked = await invoke((selector, value) => {
      const control = [...document.querySelectorAll(selector)].find(element =>
        !element.disabled && (!value || element.textContent.trim() === value))
      if (!control) return false
      control.click()
      return true
    }, selector, value)
    assert.ok(clicked, 'Missing control: ' + selector + ' ' + value)
  }
  const fill = (selector, value) => invoke((selector, value) => {
    const element = document.querySelector(selector)
    element.value = value
    element.dispatchEvent(new Event('change', {bubbles: true}))
  }, selector, value)
  const screenshot = async name => {
    if (!process.env.FG_BROWSER_SCREENSHOTS) return
    await invoke(async () => {
      await new Promise(resolve => requestAnimationFrame(resolve))
      await Promise.allSettled(document.getAnimations().map(animation => animation.finished))
    })
    const location = process.env.FG_BROWSER_SCREENSHOTS
    await mkdir(location, {recursive: true})
    const {data} = await send('Page.captureScreenshot', {format: 'png'})
    await writeFile(join(location, name + '.png'), Buffer.from(data, 'base64'))
  }

  const issues = []
  const axeSource = (await import('./frontend/node_modules/axe-core/axe.min.js')).default.source
  async function scan(name) {
    await run(axeSource+';void 0')
    const violations = await run(`axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}).then(r=>r.violations.map(v=>[v.id,v.nodes.slice(0,3).map(n=>[n.target,n.failureSummary])]))`)
    console.log(name, 'axe', JSON.stringify(violations))
    if (violations.length) issues.push(name+' accessibility')
  }
  async function viewport(width, name) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:width<500?844:980,deviceScaleFactor:1,mobile:width<500})
    await sleep(280)
    const overflow=await run(`document.documentElement.scrollWidth > innerWidth ? document.documentElement.scrollWidth : 0`)
    if (overflow) issues.push([name,width,overflow])
    await screenshot(name+'-'+width)
  }
  async function contrast(name, selectors) {
    const values = await invoke(selectors=>selectors.map(selector=>{
      const node=document.querySelector(selector)
      let parent=node
      while (getComputedStyle(parent).backgroundColor==='rgba(0, 0, 0, 0)' && parent.parentElement) parent=parent.parentElement
      const fg=getComputedStyle(node).color, bg=getComputedStyle(parent).backgroundColor
      function lum(rgb) {
        const [r,g,b]=rgb.match(/[0-9]+/g).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
        return .2126*r+.7152*g+.0722*b
      }
      const a=lum(fg), b=lum(bg)
      return [selector,fg,bg,Number(((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2))]
    }),selectors)
    console.log(name,JSON.stringify(values))
    if(values.some(row=>row[3]<4.5)) issues.push(name+' contrast')
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 980, deviceScaleFactor: 1, mobile: false})
  await waitFor(async () => {
    if (backend.exitCode !== null) throw new Error('FraudGuard exited during startup')
    return fetch(origin + '/api/ready').then(response => response.ok).catch(() => false)
  }, 'FraudGuard startup', 45_000)
  await send('Page.navigate', {url: origin})
  await text('h2', 'Sign in to FraudGuard')
  if(desktop) {
    await text('small','Local demo only')
    await viewport(1440,'login')
    await contrast('login',['.brand','.intro h1','.intro em','.intro p','.loginbox h2','.primary'])
    await scan('login')
    await viewport(320,'login')
    await viewport(1440,'login')
  }
  await fill('[name=username]', 'admin')
  await fill('[name=password]', password)
  if (desktop) {
    await text('small', 'Local demo only')
    await fill('[name=otp]', 'admin')
  }
  await click('button', 'Sign in')
  await text('h1', 'Risk overview')
  await text('.env', 'Live feed')
  await text('.freshness', 'Auto simulation on')

  if(desktop) {
    await text('h2','Payment review')
    const rail=['.brand','.brand span','.navlabel','nav a.active','nav a:not(.active)','nav a:not(.active) svg','.identity strong','.identity small','.identity button']
    for(const theme of ['system','dark','light']) {
      await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'},{name:'prefers-reduced-motion',value:'reduce'}]})
      await fill('[aria-label="Color theme"]',theme)
      await sleep(250)
      assert.equal(await run('document.documentElement.dataset.theme'), theme==='system'?'dark':theme)
      await contrast(theme,rail)
      if(theme!=='system') await scan(theme+' overview')
      assert.equal(await run('document.getAnimations().length'),0)
    }
    for(const width of [1440,1280,1024,768,390,320]) await viewport(width,'overview')
    await viewport(1440,'overview')
    await send('Emulation.setEmulatedMedia',{features:[]})
    await click('nav a','Transactions')
    await text('h2','Payment ledger')
    await fill('[name=sort]','risk')
    await click('button','Apply filters')
    await waitFor(()=>run("!!document.querySelector('.ledger .high')"),'risk sort')
    await screenshot('ledger')
    await scan('transactions')
    await click('.ledger a')
    await text('h2','Contributing signals')
    await click('.actions a','Ledger')
    await waitFor(()=>run("!!document.querySelector('.ledger [aria-current]')"),'selected payment')
    assert.equal(await run("document.querySelector('[name=sort]').value"),'risk')
    await click('nav a','Overview')
    await text('h2','Transaction activity')
  }
  await click('.selector button','5m')
  await waitFor(() => run("Number(document.querySelector('.tiles dd')?.textContent) > 0"),
    'an automatically generated payment in the dashboard', 25_000)
  await waitFor(() => run("[...document.querySelectorAll('.bar')].some(bar => /[1-9]\\d* payments?/.test(bar.getAttribute('aria-label')))"),
    'a populated live activity bucket')
  await click('.selector button', '24h')
  assert.equal(await run("document.querySelectorAll('.bar').length"), 24)
  assert.ok(await run("[...document.querySelectorAll('.bar')].some(bar => /[1-9]\\d* payments?/.test(bar.getAttribute('aria-label')))"))
  await fill('[aria-label="Color theme"]', 'light')
  await screenshot('overview-light')

  await click('nav a', 'Simulator')
  await text('h2', 'Combined risk')
  await invoke(() => [...document.querySelectorAll('.scenario')].find(card =>
    card.querySelector('h2').textContent === 'Combined risk').querySelector('button').click())
  await text('h2', 'Generated payments')
  await click('.generated-list li:last-child a')
  await text('h1', 'Transaction detail')
  await text('h2', 'Contributing signals')
  await text('.actions a', 'Open linked case')
  assert.equal(await run("document.querySelectorAll('.evidence').length"),4)
  await screenshot('evidence')
  if(desktop) await scan('evidence')
  await click('.actions a', 'Open linked case')
  await text('h1', 'Case investigation')
  await text('.tiles dd', 'Unassigned')
  await click('button', 'Claim case')
  await text('.tiles dd', 'admin')

  if(desktop) {
    await viewport(320,'investigation')
    await viewport(1280,'investigation')
    await scan('investigation')
  }
  for (const [action, status] of [
    ['IN_REVIEW', 'In review'], ['CONFIRMED_SUSPICIOUS', 'Confirmed suspicious'], ['CLOSED', 'Closed'],
  ]) {
    await fill('[name=action]', action)
    await fill('[name=note]', 'Browser verified ' + status)
    await click('button', 'Record action')
    await text('.tiles dd', status)
    await text('.timeline span', 'Browser verified ' + status)
  }
  assert.equal(await run("document.querySelector('[name=action]') === null"), true)
  await text('.outcome-line','Confirmed suspicious')
  assert.equal(await run("fetch('/api/audit/integrity').then(r=>r.json()).then(r=>r.valid)"),true)
  await screenshot('case-closed')

  const closedCase = await run("document.querySelector('.case-id').textContent")
  await click('nav a', 'Case queue')
  await text('h2', 'Investigation queue')
  assert.equal(await run("document.querySelector('.queue-filter select').value"), 'active')
  await fill('.queue-filter select', 'closed')
  await waitFor(() => invoke(id => [...document.querySelectorAll('table a')]
    .some(link => link.getAttribute('href') === '/cases/' + id), closedCase), 'closed case in the archive view')

  await click('nav a', 'Analytics')
  await text('h2', 'Threshold comparison')
  await click('.threshold-controls button:first-child')
  await text('.threshold-controls small', 'Preview threshold')
  assert.equal(await run("document.querySelectorAll('.benchmark-bars dd strong').length"), 3)
  await screenshot('analytics')
  if(desktop) {
    for (const [name,heading] of [['Risk rules','Scoring rules'],['System health','Audit integrity'],['Settings','Display preferences'],['Risk monitor','Transaction activity'],['Simulator','Combined risk'],['Transactions','Payment ledger'],['Case queue','Investigation queue'],['Analytics','Threshold comparison']]) {
      await click('nav a',name)
      await text('h2',heading)
      await viewport(320,name)
      await viewport(1280,name)
      await scan(name)
    }
  }

  await click('nav a', 'Overview')
  await text('h2', 'Transaction activity')
  await fill('[aria-label="Color theme"]', 'dark')
  await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true})
  await click('.menubtn')
  assert.equal(await run("document.querySelector('.menubtn').getAttribute('aria-expanded')"), 'true')
  await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27})
  assert.equal(await run("document.querySelector('.menubtn').getAttribute('aria-expanded')"), 'false')
  assert.equal(await run("document.activeElement.className"), 'menubtn')
  await waitFor(() => run("getComputedStyle(document.querySelector('#workspace-nav')).visibility === 'hidden'"), 'the drawer to finish closing')
  assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'))
  assert.equal(await run("[...document.querySelectorAll('.chart-axis span')].filter(node => node.getClientRects().length).length"), 3)
  await run("document.querySelector('.bar[tabindex=\"0\"]').focus()")
  await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Home', windowsVirtualKeyCode: 36})
  assert.ok(await run("document.activeElement === document.querySelector('.bar:first-child')"))
  await screenshot('overview-mobile-dark')

  await send('Network.enable')
  await send('Network.emulateNetworkConditions', {offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0})
  await text('.env', 'Offline')
  await text('.freshness', 'Showing last snapshot')
  assert.ok(await run("document.querySelector('.tiles dd') !== null"))
  await send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1})
  await text('.env', 'Live feed')
  await text('.freshness', 'Ledger synced')
  assert.equal(await run("document.documentElement.dataset.theme"), 'dark')

  await send('Network.setBlockedURLs', {urls: [origin + '/api/stream']})
  await send('Page.reload')
  await text('.env', 'Polling')
  await text('.freshness', 'Ledger synced')
  assert.equal(await run("document.documentElement.dataset.theme"), 'dark')
  await click('.menubtn')
  await click('[aria-label="Sign out"]')
  await text('h2','Sign in to FraudGuard')
  assert.equal(await run("fetch('/api/me').then(r=>r.status)"),401)
  assert.deepEqual(issues,[])
  assert.deepEqual(runtimeErrors, [], 'No uncaught page errors')
  console.log('Browser passed: live data, chart ranges and keyboard controls, full case workflow, analytics, mobile, themes and network recovery.')
} catch (error) {
  if (backend && backend.exitCode !== null && logs) console.error(logs)
  if (browserLogs) console.error(browserLogs)
  throw error
} finally {
  socket?.close()
  await Promise.all([stop(browser), stop(backend)])
  await rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 150})
}
