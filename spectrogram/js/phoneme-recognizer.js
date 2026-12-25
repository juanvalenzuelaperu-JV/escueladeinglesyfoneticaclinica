import { AutoModelForCTC, Wav2Vec2FeatureExtractor } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2";

(() => {
  "use strict";
  const MODEL_ID = "qnighy/wav2vec2-xlsr-53-espeak-cv-ft-ONNX";
  let model = null, extractor = null, vocab = null, loading = null;
  let recorder = null, chunks = [], mode = "isolated";
  const $ = (id) => document.getElementById(id);
  const panel = document.createElement("section");
  panel.id = "phonemeRecognizer";
  panel.innerHTML = `
    <div class="pr-head"><strong>Identificador de fonemas · IPA</strong><span id="prStatus">MODELO SIN CARGAR</span></div>
    <div class="pr-modes"><button type="button" data-mode="isolated" class="active">Fonema aislado</button><button type="button" data-mode="continuous">Lectura continua</button></div>
    <div class="pr-note" id="prNote">El análisis se realiza en este dispositivo. La primera carga descarga aproximadamente 230 MB.</div>
    <div class="pr-actions"><button type="button" id="prLoad">Cargar identificador</button><button type="button" id="prRecord" disabled>Grabar fonema · 2 s</button><button type="button" id="prStop" disabled>Detener lectura</button></div>
    <div class="pr-result"><span>Secuencia fonética reconocida</span><strong id="prOutput">Esperando una muestra…</strong></div>
    <div class="pr-foot">Prototipo experimental. La lectura continua se procesa al detener la grabación; no representa todavía una alineación temporal exacta de cada fonema.</div>`;
  document.body.appendChild(panel);
  const toggle = document.createElement("button");
  toggle.id = "prToggle"; toggle.type = "button"; toggle.textContent = "Reconocer IPA";
  toggle.addEventListener("click", () => panel.classList.toggle("pr-hidden"));
  document.body.appendChild(toggle);

  function status(text){ $("prStatus").textContent=text; }
  function note(text){ $("prNote").textContent=text; }
  function activeStream(){
    const stream = window.schoolSpectrogram?.player?.stream;
    return stream && stream.getAudioTracks().some(t=>t.readyState==="live") ? stream : null;
  }
  async function loadModel(){
    if(model) return;
    if(loading) return loading;
    loading=(async()=>{
      status("CARGANDO MODELO…"); $("prLoad").disabled=true;
      note("Descargando modelo Q4 (~230 MB) y vocabulario IPA. La descarga puede tardar según tu conexión.");
      const id = MODEL_ID;
      // Se usa exactamente la API documentada por el autor del modelo.
      // En navegador, Transformers.js selecciona WASM por defecto; q4 evita
      // descargar la variante q8 predeterminada, que es menos adecuada aquí.
      const [loadedModel, loadedExtractor] = await Promise.all([
        AutoModelForCTC.from_pretrained(id,{dtype:"q4"}),
        Wav2Vec2FeatureExtractor.from_pretrained(id)
      ]);
      const response=await fetch("https://huggingface.co/"+id+"/resolve/main/vocab.json");
      if(!response.ok) throw new Error("No se pudo descargar el vocabulario IPA.");
      const map=await response.json(), loadedVocab=[];
      for(const [token,index] of Object.entries(map)) loadedVocab[index]=token;
      // Publicar el estado listo solo cuando modelo, extractor y vocabulario
      // estén disponibles; así un error de vocabulario permite reintentar.
      model=loadedModel; extractor=loadedExtractor; vocab=loadedVocab;
      status("MODELO LISTO"); note("Modelo cargado. La voz permanece en el navegador y no se envía a CAPS ni a Supabase.");
      $("prRecord").disabled=false;
    })().catch(error=>{status("ERROR DE CARGA");note(error.message||"No se pudo cargar el modelo.");$("prLoad").disabled=false;throw error;}).finally(()=>{loading=null;});
    return loading;
  }
  function resample(buffer,targetRate=16000){
    const source=buffer.getChannelData(0);
    if(buffer.sampleRate===targetRate) return source;
    const length=Math.ceil(source.length*targetRate/buffer.sampleRate);
    const offline=new OfflineAudioContext(1,length,targetRate);
    const mono=offline.createBuffer(1,source.length,buffer.sampleRate);
    mono.copyToChannel(source,0);
    const src=offline.createBufferSource();src.buffer=mono;src.connect(offline.destination);src.start(0);
    return offline.startRendering().then(b=>b.getChannelData(0));
  }
  async function decode(blob){
    const ctx=new (window.AudioContext||window.webkitAudioContext)();
    try{
      const raw=await blob.arrayBuffer();
      const decoded=await ctx.decodeAudioData(raw);
      const mono=ctx.createBuffer(1,decoded.length,decoded.sampleRate);
      const channel=decoded.getChannelData(0);mono.copyToChannel(channel,0);
      return await resample(mono,16000);
    }finally{await ctx.close();}
  }
  async function recognize(blob){
    status("ANALIZANDO AUDIO…"); $("prOutput").textContent="Procesando…";
    const pcm=await decode(blob);
    if(pcm.length<16000*0.25) throw new Error("La muestra es demasiado corta. Intenta otra vez.");
    const inputs=await extractor(pcm);
    const {logits}=await model(inputs);
    const [,frames,size]=logits.dims, data=logits.data, tokens=[];
    let previous=-1;
    for(let t=0;t<frames;t++){
      let best=0;
      for(let v=1;v<size;v++) if(data[t*size+v]>data[t*size+best]) best=v;
      if(best===previous) continue;
      previous=best;
      if(vocab[best] && vocab[best]!=="<pad>") tokens.push(vocab[best]);
    }
    const result=tokens.join(" ").trim();
    $("prOutput").textContent=result||"No se reconocieron fonemas con claridad.";
    status("ANÁLISIS COMPLETADO");
  }
  function startRecording(){
    const stream=activeStream();
    if(!stream){note("Primero activa el micrófono del espectrograma. Este módulo reutiliza esa misma captura.");return;}
    if(!window.MediaRecorder){note("Este navegador no admite MediaRecorder.");return;}
    chunks=[];
    const types=["audio/webm;codecs=opus","audio/webm","audio/mp4"];
    const mime=types.find(t=>MediaRecorder.isTypeSupported(t));
    recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
    recorder.addEventListener("dataavailable",e=>{if(e.data?.size)chunks.push(e.data);});
    recorder.addEventListener("stop",async()=>{
      try{await recognize(new Blob(chunks,{type:recorder.mimeType||mime||"audio/webm"}));}
      catch(error){status("ERROR");note(error.message||"No se pudo analizar la muestra.");}
      $("prRecord").disabled=false;$("prStop").disabled=true;
      $("prRecord").textContent=mode==="isolated"?"Grabar fonema · 2 s":"Iniciar lectura";
    },{once:true});
    recorder.start();
    $("prRecord").disabled=true;$("prStop").disabled=false;
    status(mode==="isolated"?"GRABANDO FONEMA…":"LEYENDO…");
    if(mode==="isolated") setTimeout(()=>{if(recorder?.state==="recording")recorder.stop();},2000);
  }
  $("prLoad").addEventListener("click",async()=>{try{await loadModel();}catch(_){}});
  $("prRecord").addEventListener("click",startRecording);
  $("prStop").addEventListener("click",()=>{if(recorder?.state==="recording")recorder.stop();});
  panel.querySelectorAll("[data-mode]").forEach(button=>button.addEventListener("click",()=>{
    if(recorder?.state==="recording") return;
    mode=button.dataset.mode;
    panel.querySelectorAll("[data-mode]").forEach(b=>b.classList.toggle("active",b===button));
    $("prRecord").textContent=mode==="isolated"?"Grabar fonema · 2 s":"Iniciar lectura";
    $("prStop").disabled=true;
    note(mode==="isolated"?"Pronuncia un solo fonema. Para oclusivas, intenta una liberación natural, sin añadir una vocal obligatoria.":"Lee una frase o fragmento breve. La secuencia IPA se mostrará al detener la grabación.");
  }));
  if(!activeStream()) note("Activa primero el micrófono original del espectrograma. El reconocedor no abre otro micrófono.");
})();