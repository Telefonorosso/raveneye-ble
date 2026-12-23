/* RavenEyeRX POC16: no network requests, credentials never saved by this page. */
"use strict";
const SERVICE = "7e295801-f447-4cb7-b53e-9dc21ca5c414";
const COMMAND = "7e295802-f447-4cb7-b53e-9dc21ca5c414";
const STATUS = "7e295803-f447-4cb7-b53e-9dc21ca5c414";
function encodeFrames(message) {
  const bytes = new TextEncoder().encode(JSON.stringify(message));
  if (bytes.length > 512) throw new Error("Message too long.");
  const chunks = [];
  for (let i=0;i<bytes.length;i+=19) {
    const data=bytes.slice(i,i+19);
    const kind = bytes.length<=19 ? 3 : i===0 ? 0 : i+19>=bytes.length ? 2 : 1;
    const frame=new Uint8Array(data.length+1); frame[0]=kind; frame.set(data,1);
    chunks.push(frame);
  }
  return chunks;
}
if (typeof module !== "undefined" && module.exports) module.exports={encodeFrames,SERVICE,COMMAND,STATUS};
if (typeof document !== "undefined") {
const $ = id => document.getElementById(id);
let device, command, statusChar, polling, io=false, connected=false, selected="", last=null;
const stateNames = {
  IDLE:["Perform a factory reset on the RavenEye","Power on the RavenEye, restore its factory settings, then start provisioning."],
  STARTING:["Preparing receiver","Please wait. Existing video reception may be interrupted."],
  SCANNING:["Searching for RavenEye","Scanning for nearby RavenEye Wi-Fi networks."],
  CONNECTING_WIFI:["Connecting to RavenEye","Authenticating and obtaining a local IPv4 address."],
  CHECKING_BAND:["Checking Wi-Fi frequency","Identifying the RavenEye Wi-Fi band."],
  SWITCHING_BAND:["Switching RavenEye to 2.4 GHz","The transmitter may briefly disappear from Wi-Fi. Please keep it powered on."],
  WAITING_24GHZ:["Reconnecting on 2.4 GHz","Waiting for the 2.4 GHz connection on the selected receiver adapter."],
  VERIFYING_PROTOCOL:["Verifying transmission","Checking the RavenEye handshake and video protocol."],
  SAVING:["Saving configuration","The verified Wi-Fi profile is being saved."],
  SELECT_RAVENEYE:["Select your RavenEye","More than one RavenEye was found. Choose the correct network."],
  NO_RAVENEYE:["No RavenEye found","Check power, factory reset and the supported Wi-Fi band, then scan again."],
  AUTH_FAILED:["Wi-Fi authentication failed","Check the Wi-Fi password and signal. Try the correct password or restore factory settings."],
  WIFI_FAILED:["Could not connect to RavenEye","Check the signal and Wi-Fi authentication. Try again, optionally with a different password."],
  IP_FAILED:["No suitable IPv4 address","Check your RavenEye's DHCP configuration and restore factory settings if needed."],
  BAND_COMMAND_FAILED:["Band switch not confirmed","The RavenEye did not accept the band-switch session. Check the transmitter and retry provisioning."],
  BAND_VERIFY_FAILED:["2.4 GHz connection could not be verified","Check that the RavenEye is on 2.4 GHz and retry. The transmitter may already have changed band."],
  PROTOCOL_FAILED:["Transmission could not be verified","Wi-Fi was connected, but the RavenEye protocol did not complete. Check the transmitter and retry."],
  NO_WIFI:["No supported Wi-Fi interface","Check the receiver's internal Wi-Fi or supported USB adapter."],
  WIFI_CHANGED:["Wi-Fi interface changed","Reconnect the chosen adapter and scan again."],
  RECOVERY_REQUIRED:["Recovery required","A previous configuration could not be restored. Retry provisioning or inspect the receiver journal."],
  CONFIG_INVALID:["Invalid saved configuration","Retry provisioning or inspect the receiver journal."],
  BAD_CREDENTIALS:["Invalid Wi-Fi credentials","Enter an 8–63 character printable password or a 64-digit hexadecimal key."],
  PROFILE_CREATE_FAILED:["Could not create Wi-Fi profile","Check NetworkManager and retry."],
  SYSTEM_TIMEOUT:["Receiver timed out","Retry provisioning. If the problem persists, inspect the receiver journal."],
  SYSTEM_ERROR:["Receiver error","Retry provisioning. If the problem persists, inspect the receiver journal."]
};
function notice(message=""){ $("notice").textContent=message; $("notice").hidden=!message; }
function setOptions(names, remembered) {
  const select=$("ssid"); select.replaceChildren();
  for(const name of names){const o=document.createElement("option");o.value=name;o.textContent=name;select.append(o);}
  if(names.includes(remembered))select.value=remembered;
}
function render(s) {
  const sig=JSON.stringify(s);
  if(last===sig)return;
  last=sig;
  $("state").setAttribute("aria-busy", String(Boolean(s.busy)));
  $("state").className=s.state==="COMPLETE"?"success":(!s.busy && !["IDLE","SELECT_RAVENEYE"].includes(s.state)?"failure":"");
  $("scan").hidden=true;$("configure").hidden=true;$("retry").hidden=true;
  $("selection").hidden=true;$("credentials").hidden=true;
  if(s.ssid) selected=s.ssid;
  if(s.state==="COMPLETE") {
    $("heading").textContent="Provisioning complete";
    $("description").textContent=s.video?"Your RavenEyeRX is ready on 2.4 GHz. You may close this page.":"Connect a video source to the RavenEye transmitter. Your 2.4 GHz Wi-Fi and transmission protocol are configured.";
    $("scan").textContent="Reconfigure receiver"; $("scan").hidden=false;
    return;
  }
  const msg=stateNames[s.state]||["Receiver status unavailable","Try reconnecting."];
  $("heading").textContent=msg[0]; $("description").textContent=msg[1];
  if(s.state==="IDLE") { $("scan").textContent="Start provisioning";$("scan").hidden=false; }
  else if(s.state==="SELECT_RAVENEYE") {
    setOptions(s.ssids||[],selected); $("selection").hidden=false;
    $("credentials").hidden=false;$("configure").hidden=false;$("retry").hidden=false;
    if(s.more)$("description").textContent+=" Only the first six networks are shown. Turn off unwanted transmitters and rescan if necessary.";
  } else if(["AUTH_FAILED","WIFI_FAILED"].includes(s.state)&&selected) {
    setOptions([selected],selected); $("selection").hidden=false;$("credentials").hidden=false;
    $("configure").hidden=false; $("retry").hidden=false;
  } else if(!s.busy) $("retry").hidden=false;
}
function disconnected(){
  connected=false;command=statusChar=undefined;clearTimeout(polling);
  last=null; $("connection").textContent="Disconnected";$("connection").className="";
  $("connect").hidden=false;$("connect").disabled=false;
  $("scan").hidden=$("configure").hidden=$("retry").hidden=$("selection").hidden=$("credentials").hidden=true;
  $("password").value=""; $("state").className="";$("state").setAttribute("aria-busy","false");
  $("heading").textContent="Connect your receiver"; $("description").textContent="The receiver completes an accepted provisioning command even if this browser disconnects.";
}
async function connect() {
  notice(); $("connect").disabled=true;
  try {
    if(!window.isSecureContext||!navigator.bluetooth) throw new Error("Use a Web Bluetooth-compatible browser over HTTPS (for example Chrome on your Windows PC).");
    device=await navigator.bluetooth.requestDevice({filters:[{services:[SERVICE]}]});
    device.addEventListener("gattserverdisconnected",disconnected,{once:true});
    const server=await device.gatt.connect(), service=await server.getPrimaryService(SERVICE);
    command=await service.getCharacteristic(COMMAND);statusChar=await service.getCharacteristic(STATUS);
    connected=true;last=null; $("connection").textContent="Connected";$("connection").className="connected";
    $("connect").hidden=true; await poll();
  } catch(e) { if(device&&device.gatt.connected)device.gatt.disconnect();disconnected(); notice(e.message||"Unable to connect."); }
}
async function readState(){
  const view=await statusChar.readValue();
  const s=JSON.parse(new TextDecoder().decode(view));
  if(typeof s.state!=="string"||typeof s.busy!=="boolean")throw new Error("Invalid receiver response.");
  render(s);
}
async function poll(){
  clearTimeout(polling);
  if(!connected)return;
  if(!io){
    io=true;
    try{await readState();notice();}
    catch(e){notice("Cannot read receiver status. Reconnect if this persists.");}
    finally{io=false;}
  }
  if(connected)polling=setTimeout(poll,1200);
}
async function send(msg){
  if(io||!connected||!command){notice("Receiver is busy. Please try again.");return;}
  clearTimeout(polling);io=true;notice();
  for(const id of ["scan","retry","configure"])$(id).disabled=true;
  try {
    for(const frame of encodeFrames(msg)) await command.writeValueWithResponse(frame);
    last=null;render({state:"STARTING",busy:true});
    await readState();
  } catch(e){notice("Request not confirmed. Wait for the receiver status or reconnect.");}
  finally {
    $("password").value="";io=false;
    for(const id of ["scan","retry","configure"])$(id).disabled=false;
    if(connected)polling=setTimeout(poll,500);
  }
}
function scan(){
  if(!window.confirm("Provisioning can interrupt the current video connection. Continue?"))return;
  send({op:"scan"});
}
$("connect").addEventListener("click",connect);
$("scan").addEventListener("click",scan);
$("retry").addEventListener("click",scan);
$("configure").addEventListener("click",()=>{
  if(!window.confirm("Apply this Wi-Fi configuration? Current video reception may be interrupted."))return;
  const ssid=$("ssid").value,password=$("password").value;
  if(password && !(/^[ -~]{8,63}$/.test(password)||/^[a-fA-F0-9]{64}$/.test(password))) {
    notice("Enter an 8–63 character printable password or a 64-digit hexadecimal key.");return;
  }
  send(password?{op:"configure",ssid,password}:{op:"configure",ssid});
  $("password").value="";
});
if(!window.isSecureContext||!navigator.bluetooth)notice("Web Bluetooth requires a supported browser and HTTPS.");
}
