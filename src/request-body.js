// Enforce actual streamed bytes, even when Content-Length is absent or false.
export class BodyTooLarge extends Error {}
export async function readBoundedBytes(request,max){
  const size=Number(request.headers.get("content-length")||0);
  if(size>max)throw new BodyTooLarge("payload_too_large");
  if(!request.body)return new Uint8Array();
  const reader=request.body.getReader();
  const chunks=[];let total=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>max){try{await reader.cancel();}catch{}throw new BodyTooLarge("payload_too_large");}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return bytes;
}
export async function readBoundedText(request,max){
  return new TextDecoder("utf-8",{fatal:true}).decode(await readBoundedBytes(request,max));
}
