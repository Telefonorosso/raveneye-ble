/* RavenEyeRX POC15 FIX2: event-driven notification output, immediate input. */
"use strict";
(() => {
  const P=globalThis.RXConsoleProtocol,C=P.C;
  const PROVISION="7e295801-f447-4cb7-b53e-9dc21ca5c414";
  const SERVICE="7e295831-f447-4cb7-b53e-9dc21ca5c414";
  const INPUT="7e295832-f447-4cb7-b53e-9dc21ca5c414";
  const OUTPUT="7e295833-f447-4cb7-b53e-9dc21ca5c414";
  const $=id=>document.getElementById(id);
  const term=new Terminal({cursorBlink:true,disableStdin:true,scrollback:2000,
    fontFamily:"Consolas, 'Liberation Mono', monospace",fontSize:14,
    theme:{background:"#0a0e13",foreground:"#e1e9f2",cursor:"#93dca5",selectionBackground:"#304763"}});
  const fit=new FitAddon.FitAddon();term.loadAddon(fit);term.open($("terminal"));fit.fit();
  let active=null,connecting=false,resizeTimer;
  function show(state,text="",error=false){
    $("status").textContent=state;$("status").className=error?"error":state==="Connected"?"ready":state==="Disconnected"?"":"working";
    $("message").textContent=text;$("message").className=error?"error":"";
  }
  function buttons(inSession,busy=false){
    $("connect").disabled=inSession||busy;$("disconnect").disabled=!inSession;
  }
  function bounded(promise,ms=12000){
    let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Bluetooth operation timed out.")),ms);})])
      .finally(()=>clearTimeout(timer));
  }
  function cleanup(s,reason,failed=false){
    if(active!==s)return;
    active=null;s.closed=true;clearTimeout(s.keepalive);clearTimeout(s.openTimer);
    term.options.disableStdin=true;s.queue.length=0;s.queued=0;
    try{s.output?.removeEventListener("characteristicvaluechanged",s.onNotify);}catch{}
    try{if(s.device.gatt.connected)s.device.gatt.disconnect();}catch{}
    show("Disconnected",reason,failed);buttons(false);
    if(reason)term.writeln("\r\n["+reason+"]");
  }
  function enqueue(bytes){
    const s=active;if(!s||!s.ready||s.closing||s.finalMessage)return;
    if(s.queued+bytes.length>16384){$("message").textContent="Input queue full; wait before pasting more text.";return;}
    s.queue.push(bytes);s.queued+=bytes.length;kick(s);
  }
  term.onData(data=>enqueue(new TextEncoder().encode(data)));
  term.onBinary(data=>enqueue(Uint8Array.from(data,ch=>ch.charCodeAt(0)&255)));
  term.onResize(()=>{if(active&&active.ready){active.resize=true;kick(active);}});
  new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>fit.fit(),80);}).observe($("terminal"));
  function takeInput(s){
    // Coalesce input queued while an ATT write is in flight. One response per
    // negotiated-size fragment, not per pasted character.
    const n=Math.min(440,s.queued),out=new Uint8Array(n);let pos=0;
    while(pos<n){
      const first=s.queue[0],count=Math.min(first.length,n-pos);
      out.set(first.subarray(0,count),pos);pos+=count;
      if(count===first.length)s.queue.shift();else s.queue[0]=first.subarray(count);
    }
    s.queued-=n;return out;
  }
  async function sendRaw(s,bytes,limit=s.limit){
    for(const frame of P.frames(bytes,limit)){
      if(active!==s||s.closed)throw Error("Disconnected");
      await bounded(s.input.writeValueWithResponse(frame));
    }
  }
  function keepalive(s){
    clearTimeout(s.keepalive);
    s.keepalive=setTimeout(()=>{if(active===s){s.ping=true;kick(s);}},20000);
  }
  async function send(s,payload){
    await sendRaw(s,P.concat(Uint8Array.of(C.RECORD),P.packet(s.inSeq,payload)));
    s.inSeq++;keepalive(s);
  }
  function work(s){return s.closing||s.acks.length||s.resize||s.queued||s.ping;}
  function kick(s){
    if(active!==s||s.opening||s.busy||!work(s))return;
    void flush(s);
  }
  async function flush(s){
    if(active!==s||s.opening||s.busy)return;
    s.busy=true;
    try{
      while(active===s&&work(s)){
        if(s.closing){await send(s,Uint8Array.of(C.CLOSE));cleanup(s,"Console closed.");return;}
        if(s.acks.length){
          const seq=s.acks.shift();
          await send(s,P.concat(Uint8Array.of(C.ACK),P.u32(seq)));
          if(s.finalMessage){cleanup(s,s.finalMessage);return;}
        }else if(s.resize){s.resize=false;await send(s,P.concat(Uint8Array.of(C.RESIZE),P.dimensions(term.cols,term.rows)));}
        else if(s.queued){await send(s,P.concat(Uint8Array.of(C.INPUT),takeInput(s)));}
        else{s.ping=false;await send(s,Uint8Array.of(C.PING));}
      }
    }catch(e){cleanup(s,"Console link lost or rejected. Reconnect.",true);}
    finally{s.busy=false;if(active===s&&work(s))kick(s);}
  }
  async function handlePacket(s,packet){
    if(active!==s)return;
    const {seq,plain}=packet;
    if(plain[0]===C.READY&&plain.length===3&&!s.ready){
      const size=new DataView(plain.buffer,plain.byteOffset+1,2).getUint16(0);
      if(size<20||size>244)throw Error("Invalid negotiated frame size.");
      s.limit=size;s.ready=true;clearTimeout(s.openTimer);
      term.options.disableStdin=false;
      show("Connected","Open root console · BLE notifications · "+size+" B ATT payload");term.focus();
    }else if(plain[0]===C.DATA&&s.ready&&plain.length>1){
      await bounded(new Promise(resolve=>term.write(plain.slice(1),resolve)));
    }else if(plain[0]===C.EXIT&&plain.length===5&&s.ready){
      s.finalMessage="Shell exited (status "+new DataView(plain.buffer,plain.byteOffset+1,4).getInt32(0)+").";
    }else if(plain[0]===C.ERROR&&plain.length===1){s.finalMessage="Terminal I/O error.";}
    else throw Error("Invalid console response.");
    if(active!==s)return;
    s.acks.push(seq);kick(s);
  }
  async function connect(event){
    event.preventDefault();if(connecting||active)return;let s;
    try{
      if(!window.isSecureContext||!navigator.bluetooth)throw Error("Use a Web Bluetooth-compatible browser over HTTPS.");
      connecting=true;buttons(false,true);show("Connecting","Select the RavenEyeRX receiver.");
      const device=await navigator.bluetooth.requestDevice({filters:[{services:[PROVISION]}],optionalServices:[SERVICE]});
      s={device,closed:false,ready:false,opening:true,busy:false,queue:[],queued:0,resize:false,closing:false,
        finalMessage:"",acks:[],ping:false,inSeq:1,limit:20,assembler:new P.NotifyAssembler()};
      active=s;
      device.addEventListener("gattserverdisconnected",()=>cleanup(s,"Bluetooth disconnected.",true),{once:true});
      const server=await bounded(device.gatt.connect()),service=await bounded(server.getPrimaryService(SERVICE));
      s.input=await bounded(service.getCharacteristic(INPUT));s.output=await bounded(service.getCharacteristic(OUTPUT));
      s.onNotify=e=>{
        if(active!==s)return;
        try{
          const v=e.target.value;
          const frame=new Uint8Array(v.buffer,v.byteOffset,v.byteLength).slice();
          const packet=s.assembler.feed(frame);
          if(packet)void handlePacket(s,packet).catch(()=>cleanup(s,"Invalid notification. Reconnect.",true));
        }catch(e){cleanup(s,"Invalid notification. Reconnect.",true);}
      };
      s.output.addEventListener("characteristicvaluechanged",s.onNotify);
      await bounded(s.output.startNotifications());
      if(active!==s)throw Error("Disconnected");
      term.reset();fit.fit();term.options.disableStdin=true;show("Opening","Opening the unrestricted root console.");
      s.openTimer=setTimeout(()=>cleanup(s,"No notification received. Reconnect.",true),18000);
      await sendRaw(s,P.concat(Uint8Array.of(C.OPEN),P.dimensions(term.cols,term.rows)),20);
      if(active!==s)return;
      s.opening=false;buttons(true);keepalive(s);kick(s);
    }catch(e){
      if(s&&active===s)cleanup(s,"Connection failed: check FIX2 installation and receiver journal.",true);
      else if(!s){show("Disconnected",e.message||"Unable to connect.",true);buttons(false);}
    }finally{connecting=false;}
  }
  $("connection").addEventListener("submit",connect);
  $("disconnect").addEventListener("click",()=>{if(active){active.closing=true;term.options.disableStdin=true;$("disconnect").disabled=true;kick(active);}});
  window.addEventListener("pagehide",()=>{if(active)cleanup(active,"");});
  if(!window.isSecureContext||!navigator.bluetooth)show("Disconnected","Web Bluetooth requires HTTPS and Chrome or a supported browser.",true);
})();
