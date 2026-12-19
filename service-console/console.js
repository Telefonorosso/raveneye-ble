/* Static Web Bluetooth frontend, real Xterm. Unrestricted lab console. */
"use strict";
(() => {
  const P=globalThis.RXConsoleProtocol, C=P.C;
  const PROVISION="7e295801-f447-4cb7-b53e-9dc21ca5c414";
  const SERVICE="7e295821-f447-4cb7-b53e-9dc21ca5c414";
  const INPUT="7e295822-f447-4cb7-b53e-9dc21ca5c414";
  const OUTPUT="7e295823-f447-4cb7-b53e-9dc21ca5c414";
  const $=id=>document.getElementById(id);
  const term=new Terminal({cursorBlink:true, disableStdin:true, scrollback:2000,
    fontFamily:"Consolas, 'Liberation Mono', monospace", fontSize:14,
    theme:{background:"#0a0e13",foreground:"#e1e9f2",cursor:"#93dca5",selectionBackground:"#304763"}});
  const fit=new FitAddon.FitAddon();
  term.loadAddon(fit);term.open($("terminal"));fit.fit();
  let active=null, serial=0, connecting=false;
  function show(state,text="",error=false) {
    $("status").textContent=state;
    $("status").className=error?"error":state==="Connected"?"ready":state==="Disconnected"?"":"working";
    $("message").textContent=text;
    $("message").className=error?"error":"";
  }
  function buttons(inSession,busy=false) {
    $("connect").disabled=inSession||busy;
    $("disconnect").disabled=!inSession;
  }
  function copyView(v) {return new Uint8Array(v.buffer,v.byteOffset,v.byteLength).slice();}
  function bounded(promise, ms=12000) {
    let timer;
    return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Bluetooth operation timed out.")),ms);})])
      .finally(()=>clearTimeout(timer));
  }
  function cleanup(s,reason,failed=false) {
    if(active!==s)return;
    active=null;s.closed=true;clearTimeout(s.timer);
    term.options.disableStdin=true;
    s.queue.length=0;s.queued=0;
    try{if(s.device.gatt.connected)s.device.gatt.disconnect();}catch{}
    show("Disconnected",reason,failed);buttons(false);
    if(reason)term.writeln("\r\n["+reason+"]");
  }
  function enqueue(bytes) {
    const s=active;
    if(!s||!s.ready||s.closing)return;
    if(s.queued+bytes.length>16384) {
      $("message").textContent="Input queue full; wait before pasting more text.";
      return;
    }
    for(let i=0;i<bytes.length;i+=320)s.queue.push(bytes.slice(i,i+320));
    s.queued+=bytes.length;
  }
  term.onData(data=>enqueue(new TextEncoder().encode(data)));
  term.onBinary(data=>enqueue(Uint8Array.from(data,ch=>ch.charCodeAt(0)&255)));
  term.onResize(()=>{if(active&&active.ready)active.resize=true;});
  let resizeTimer;
  new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>fit.fit(),80);}).observe($("terminal"));
  async function sendRaw(s, bytes) {
    for(const frame of P.frames(bytes)){
      if(active!==s||s.closed)throw Error("Disconnected");
      await bounded(s.input.writeValueWithResponse(frame));
    }
  }
  async function send(s, payload) {
    await sendRaw(s,P.concat(Uint8Array.of(C.RECORD),P.packet(s.inSeq,payload)));
    s.inSeq++;s.lastSent=Date.now();
  }
  function schedule(s,delay) {
    if(active===s&&!s.closed)s.timer=setTimeout(()=>pump(s),delay);
  }
  async function pump(s) {
    if(active!==s||s.closed)return;
    try {
      if(s.closing){
        await send(s,Uint8Array.of(C.CLOSE));
        cleanup(s,"Console closed.");return;
      }
      if(!s.ready&&Date.now()-s.started>18000)throw Error("Console opening was not confirmed.");
      if(s.ready&&s.resize) {
        s.resize=false;
        await send(s,P.concat(Uint8Array.of(C.RESIZE),P.dimensions(term.cols,term.rows)));
      }
      if(s.ready&&s.queue.length) {
        const next=s.queue.shift();s.queued-=next.length;
        await send(s,P.concat(Uint8Array.of(C.INPUT),next));
      }
      const raw=copyView(await bounded(s.output.readValue()));
      if(active!==s)return;
      if(raw.length) {
        const plain=P.unpack(s.outSeq,raw);
        let finalMessage="";
        if(plain[0]===C.READY&&plain.length===1&&!s.ready) {
          s.ready=true;term.options.disableStdin=false;
          show("Connected","Open root console. Commands execute on the receiver without authentication.");term.focus();
        } else if(plain[0]===C.DATA&&s.ready&&plain.length>1) {
          await bounded(new Promise(resolve=>term.write(plain.slice(1),resolve)));
        } else if(plain[0]===C.EXIT&&plain.length===5&&s.ready) {
          finalMessage="Shell exited (status "+new DataView(plain.buffer,plain.byteOffset+1,4).getInt32(0)+").";
        } else if(plain[0]===C.ERROR&&plain.length===1) {
          finalMessage="Terminal I/O error.";
        } else {throw Error("Invalid console response.");}
        await send(s,P.concat(Uint8Array.of(C.ACK),P.u32(s.outSeq)));
        s.outSeq++;
        if(finalMessage){cleanup(s,finalMessage);return;}
      } else if(Date.now()-s.lastSent>20000) {
        await send(s,Uint8Array.of(C.PING));
      }
      schedule(s,raw.length||s.queue.length||s.closing?35:140);
    } catch(e) {
      cleanup(s,"Console link lost or rejected. Reconnect.",true);
    }
  }
  async function connect(event) {
    event.preventDefault();
    if(connecting||active)return;
    let s;
    try {
      if(!window.isSecureContext||!navigator.bluetooth)
        throw Error("Use a Web Bluetooth-compatible browser over HTTPS.");
      connecting=true;buttons(false,true);show("Connecting","Select the RavenEyeRX receiver.");
      // Request the advertised POC14 UUID; permission for the extra service is explicit.
      const device=await navigator.bluetooth.requestDevice({filters:[{services:[PROVISION]}],optionalServices:[SERVICE]});
      s={device,id:++serial,closed:false,ready:false,queue:[],queued:0,resize:false,
         closing:false,timer:null,inSeq:1,outSeq:0,lastSent:Date.now(),started:Date.now()};
      active=s;
      device.addEventListener("gattserverdisconnected",()=>cleanup(s,"Bluetooth disconnected.",true),{once:true});
      const server=await bounded(device.gatt.connect());
      const service=await bounded(server.getPrimaryService(SERVICE));
      s.input=await bounded(service.getCharacteristic(INPUT));
      s.output=await bounded(service.getCharacteristic(OUTPUT));
      term.reset();fit.fit();term.options.disableStdin=true;
      show("Opening","Opening the unrestricted root console.");
      await sendRaw(s,P.concat(Uint8Array.of(C.OPEN),P.dimensions(term.cols,term.rows)));
      s.started=Date.now();s.lastSent=Date.now();
      buttons(true);
      schedule(s,0);
    } catch(e) {
      if(s&&active===s) cleanup(s,"Connection failed: console may be busy, or check the receiver journal.",true);
      else if(!s){show("Disconnected",e.message||"Unable to connect.",true);buttons(false);}
    } finally {connecting=false;}
  }
  $("connection").addEventListener("submit",connect);
  $("disconnect").addEventListener("click",()=>{
    if(active){active.closing=true;term.options.disableStdin=true;$("disconnect").disabled=true;}
  });
  window.addEventListener("pagehide",()=>{
    const s=active;if(s){s.closed=true;clearTimeout(s.timer);try{s.device.gatt.disconnect();}catch{}}
  });
  if(!window.isSecureContext||!navigator.bluetooth)
    show("Disconnected","Web Bluetooth requires HTTPS and a supported browser such as Chrome on Windows.",true);
})();
