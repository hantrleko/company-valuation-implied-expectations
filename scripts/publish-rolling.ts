import { existsSync } from 'node:fs'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { publish } from './rolling-publication'

const [packetPath,priorPath,outputPath]=process.argv.slice(2)
const load=async (path:string)=>JSON.parse(await readFile(path,'utf8'))
const prior=existsSync(priorPath)?await load(priorPath):null
const {candidate,summary}=await publish(await load(packetPath),prior,
  process.env.GITHUB_RUN_ID!,process.env.GITHUB_SHA!)
await writeFile(outputPath,JSON.stringify(candidate)+'\n',{flag:'wx'})
if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,summary)
console.log(summary)
