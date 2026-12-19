/* RavenEyeRX POC15 FIX1 OPEN CONSOLE. Plaintext lab protocol. */
(function (root) {
  "use strict";
  const C=Object.freeze({OPEN:1, RECORD:2, INPUT:1, RESIZE:2, ACK:3, CLOSE:4, PING:5, READY:16, DATA:17, EXIT:18, ERROR:19});
  function concat(...parts) {
    const bytes=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
    let offset=0;
    for(const p of parts){bytes.set(p,offset);offset+=p.length;}
    return bytes;
  }
  function u32(n) {
    if(!Number.isInteger(n)||n<0||n>=2**32)throw Error("Sequence exhausted");
    const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n);return b;
  }
  function dimensions(cols,rows) {
    const a=new Uint8Array(4),v=new DataView(a.buffer);
    v.setUint16(0,Math.min(300,Math.max(2,cols)));
    v.setUint16(2,Math.min(150,Math.max(2,rows)));
    return a;
  }
  function packet(seq,data){
    if(!data.length||data.length+4>512)throw Error("Invalid record.");
    return concat(u32(seq),data);
  }
  function unpack(seq,record){
    if(record.length<5||record.length>480||new DataView(record.buffer,record.byteOffset,4).getUint32(0)!==seq)
      throw Error("Invalid console packet or sequence.");
    return record.slice(4);
  }
  function frames(bytes){
    if(!bytes.length||bytes.length>513)throw Error("Invalid BLE packet length.");
    const results=[];
    for(let i=0;i<bytes.length;i+=19){
      const segment=bytes.slice(i,i+19);
      const kind=bytes.length<=19?3:i===0?0:i+19>=bytes.length?2:1;
      results.push(concat(Uint8Array.of(kind),segment));
    }
    return results;
  }
  const api={C,concat,u32,dimensions,packet,unpack,frames};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.RXConsoleProtocol=api;
})(globalThis);
