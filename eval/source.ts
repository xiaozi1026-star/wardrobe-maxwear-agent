import { createInflateRaw } from 'node:zlib'
import { createWriteStream } from 'node:fs'
import { once } from 'node:events'

async function extract(id:string, name:string, cap:number) {
  const r = await fetch('https://drive.usercontent.google.com/download?export=download&confirm=t&id='+id,{signal:AbortSignal.timeout(180000)})
  if(!r.ok || !r.body) throw Error(r.statusText)
  const reader=r.body.getReader()
  const stream=createInflateRaw()
  let head=Buffer.alloc(0)
  while(head.length<80) head=Buffer.concat([head,(await reader.read()).value!])
  if(head.readUInt32LE()!==0x04034b50 || head.readUInt16LE(8)!==8) throw Error('expected ZIP deflate')
  stream.write(head.subarray(30+head.readUInt16LE(26)+head.readUInt16LE(28)))
  const pump=(async()=>{
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      if(!stream.write(value))await once(stream,'drain')
    }
    stream.end()
  })().catch(e=>stream.destroy(e))
  const file=createWriteStream('eval/'+name+'.tmp')
  let lines=0, tail=''
  stream.setEncoding('utf8')
  for await(const chunk of stream){
    const rows=(tail+chunk).split('\n')
    tail=rows.pop()!
    for(const line of rows){
      lines++
      if(name==='outfits'){
        line.split(',')[1]?.trim().split(';').forEach((id:string)=>ids.add(id))
        file.write(line+'\n')
      }else{
        const [id,cat,,...title]=line.split(',')
        if(ids.has(id))file.write([id,cat,title.join(',')].join('\t')+'\n')
      }
      if(lines>=cap)break
    }
    if(lines>=cap){await reader.cancel();break}
  }
  file.end()
  await once(file,'finish')
  await pump
  console.log(name,lines,ids.size)
}
const ids=new Set<string>()
await extract('1HFKUqBe5oMizU0lxy6sQE5Er1w9x-cC4','outfits',200000)
await extract('17MAGl20_mf9V8j0-J6c7T3ayfZd-dIx8','items',5000000)

