// The CLI owns authentication. Only the public run number is passed to the browser.
import { execFile, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const repo='hantrleko/company-valuation-implied-expectations'
const api='repos/'+repo+'/actions/workflows/refresh-rolling.yml/dispatches'
const github='https://github.com/'+repo+'/actions/workflows/refresh-rolling.yml'
const name=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).name
const target=name==='industry-profit-pool'?
  'https://hantrleko.github.io/industry-profit-pool/expectations/rolling/':
  'https://hantrleko.github.io/company-valuation-implied-expectations/?page=rolling'
const url=new URL(target)
const run=args=>execFileSync('gh',args,{windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000})
try {
  run(['auth','status','--hostname','github.com','--active'])
  const text=run(['api','--hostname','github.com','--method','POST','-H','X-GitHub-Api-Version: 2026-03-10',
    api,'-f','ref=main'])
  const id=String(JSON.parse(text).workflow_run_id)
  if(!/^[1-9]\d{0,17}$/.test(id))throw Error('Missing run number')
  url.searchParams.set('job',id)
  console.log('US3 update:',url.href)
  console.log('GitHub run: https://github.com/'+repo+'/actions/runs/'+id)
  if(process.platform==='win32' && process.env.RESEARCH_NO_BROWSER!=='1') {
    execFile('explorer.exe',[url.href],{windowsHide:true})
  }
} catch {
  console.error('Update could not be confirmed. Check the run list before retrying.')
  console.error(github)
  console.error('This shortcut requires the GitHub CLI signed in to github.com with Actions write access.')
  process.exitCode=1
}
