import process from 'node:process';
import console from 'node:console';
import { discover } from '../../packages/a2a/dist/index.js';
const agent = await discover(process.argv[2]);
console.log('Declared agent and skills', agent.declaredName, agent.declaredSkills);
if (process.argv[3]) console.log(await agent.send(process.argv[3]));
