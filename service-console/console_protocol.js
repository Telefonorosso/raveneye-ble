/* RavenEyeRX POC15 FIX2 FAST OPEN CONSOLE. Plaintext lab protocol. */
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
  function frames(bytes,limit=20){
    if(!Number.isInteger(limit)||limit<20||limit>244)throw Error("Invalid frame size.");
    const step=limit-1;
    if(!bytes.length||bytes.length>513)throw Error("Invalid BLE packet length.");
    const results=[];
    for(let i=0;i<bytes.length;i+=step){
      const segment=bytes.slice(i,i+step);
      const kind=bytes.length<=step?3:i===0?0:i+step>=bytes.length?2:1;
      results.push(concat(Uint8Array.of(kind),segment));
    }
    return results;
  }
  class NotifyAssembler {
    constructor(){this.seq=0;this.record=null;}
    feed(frame){
      if(frame.length<9||frame.length>244)throw Error("Invalid notification.");
      const v=new DataView(frame.buffer,frame.byteOffset,frame.byteLength);
      const seq=v.getUint32(0),total=v.getUint16(4),offset=v.getUint16(6),part=frame.slice(8);
      if(seq<this.seq)return null;
      if(seq!==this.seq||total<5||total>480||offset+part.length>total)
        throw Error("Notification sequence or length invalid.");
      if(!this.record)this.record={bytes:new Uint8Array(total),seen:new Uint8Array(total),count:0};
      const r=this.record;
      if(r.bytes.length!==total)throw Error("Notification size changed.");
      for(let i=0;i<part.length;i++){
        const j=offset+i;
        if(!r.seen[j]){r.seen[j]=1;r.count++;r.bytes[j]=part[i];}
        else if(r.bytes[j]!==part[i])throw Error("Conflicting notification.");
      }
      if(r.count!==total)return null;
      const plain=unpack(seq,r.bytes);
      this.record=null;this.seq++;
      return {seq,plain};
    }
  }
  const api={C,concat,u32,dimensions,packet,unpack,frames,NotifyAssembler};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.RXConsoleProtocol=api;
})(globalThis);
