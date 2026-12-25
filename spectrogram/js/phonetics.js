(function () {
  'use strict';
  var panel, values={f0:0,f1:0,f2:0,f3:0},lastUpdate=0,timeData,freqData,sampleRate=44100;
  var activeFilter='all', searchTerm='', selectedPhoneme=null;
  var vowelRefs=[
    {ipa:'/iː/',name:'fleece · sheep',f1:300,f2:2500},
    {ipa:'/ɪ/',name:'kit · ship',f1:430,f2:2100},
    {ipa:'/e/',name:'dress',f1:530,f2:1900},
    {ipa:'/æ/',name:'trap',f1:700,f2:1750},
    {ipa:'/ɑː/',name:'bath / father',f1:750,f2:1100},
    {ipa:'/ɒ/',name:'lot',f1:650,f2:950},
    {ipa:'/ɔː/',name:'thought',f1:500,f2:900},
    {ipa:'/ʊ/',name:'foot',f1:470,f2:1200},
    {ipa:'/uː/',name:'goose',f1:330,f2:900},
    {ipa:'/ʌ/',name:'strut',f1:600,f2:1300},
    {ipa:'/ɜː/',name:'nurse',f1:500,f2:1400},
    {ipa:'/ə/',name:'about · schwa',f1:500,f2:1500}
  ];
  var phonemes=[
    {ipa:'/iː/',group:'vowel',name:'FLEECE',word:'sheep',tip:'Vocal larga y cerrada anterior; labios extendidos.',feature:'Monoptongo largo'},
    {ipa:'/ɪ/',group:'vowel',name:'KIT',word:'ship',tip:'Vocal casi cerrada, anterior y relajada.',feature:'Monoptongo corto'},
    {ipa:'/e/',group:'vowel',name:'DRESS',word:'bed',tip:'Vocal media-abierta anterior.',feature:'Monoptongo corto'},
    {ipa:'/æ/',group:'vowel',name:'TRAP',word:'cat',tip:'Vocal abierta anterior; mandíbula baja.',feature:'Monoptongo corto'},
    {ipa:'/ɑː/',group:'vowel',name:'PALM / BATH',word:'father',tip:'Vocal abierta posterior o centralizada según acento.',feature:'Monoptongo largo'},
    {ipa:'/ɒ/',group:'vowel',name:'LOT',word:'hot',tip:'Vocal abierta posterior redondeada en variedades no cot-caught merged.',feature:'Monoptongo corto'},
    {ipa:'/ɔː/',group:'vowel',name:'THOUGHT',word:'thought',tip:'Vocal media-abierta posterior redondeada; varía por dialecto.',feature:'Monoptongo largo'},
    {ipa:'/ʊ/',group:'vowel',name:'FOOT',word:'book',tip:'Vocal casi cerrada posterior y relajada.',feature:'Monoptongo corto'},
    {ipa:'/uː/',group:'vowel',name:'GOOSE',word:'food',tip:'Vocal cerrada posterior; puede adelantarse según el acento.',feature:'Monoptongo largo'},
    {ipa:'/ʌ/',group:'vowel',name:'STRUT',word:'cup',tip:'Vocal media-abierta central.',feature:'Monoptongo corto'},
    {ipa:'/ɜː/',group:'vowel',name:'NURSE',word:'bird',tip:'Vocal central media larga en acentos no róticos.',feature:'Monoptongo largo'},
    {ipa:'/ə/',group:'vowel',name:'SCHWA',word:'about',tip:'Vocal central reducida, frecuente en sílabas átonas.',feature:'Vocal neutra'},
    {ipa:'/eɪ/',group:'diphthong',name:'FACE',word:'day',tip:'Deslizamiento desde una vocal media hacia una posición más cerrada anterior.',feature:'Diptongo'},
    {ipa:'/aɪ/',group:'diphthong',name:'PRICE',word:'my',tip:'Deslizamiento desde una posición abierta hacia una cerrada anterior.',feature:'Diptongo'},
    {ipa:'/ɔɪ/',group:'diphthong',name:'CHOICE',word:'boy',tip:'Deslizamiento desde una posición posterior redondeada hacia una anterior.',feature:'Diptongo'},
    {ipa:'/əʊ/',group:'diphthong',name:'GOAT',word:'go',tip:'Diptongo de referencia británica; en EE. UU. suele transcribirse /oʊ/.',feature:'Diptongo'},
    {ipa:'/aʊ/',group:'diphthong',name:'MOUTH',word:'now',tip:'Deslizamiento desde una posición abierta hacia una posterior cerrada.',feature:'Diptongo'},
    {ipa:'/ɪə/',group:'diphthong',name:'NEAR',word:'near',tip:'Diptongo centrante tradicional; puede ser monoptongado o rótico según acento.',feature:'Diptongo variable'},
    {ipa:'/eə/',group:'diphthong',name:'SQUARE',word:'care',tip:'Diptongo centrante tradicional; varía notablemente por dialecto.',feature:'Diptongo variable'},
    {ipa:'/ʊə/',group:'diphthong',name:'CURE',word:'tour',tip:'Diptongo centrante tradicional, hoy monoptongado en muchos hablantes.',feature:'Diptongo variable'},
    {ipa:'/p/',group:'consonant',name:'P',word:'pen',tip:'Oclusiva bilabial sorda; cierre de ambos labios y liberación.',feature:'Oclusiva · sorda'},
    {ipa:'/b/',group:'consonant',name:'B',word:'book',tip:'Oclusiva bilabial sonora; cierre de ambos labios y liberación.',feature:'Oclusiva · sonora'},
    {ipa:'/t/',group:'consonant',name:'T',word:'tea',tip:'Oclusiva alveolar sorda; la aspiración depende de la posición y el acento.',feature:'Oclusiva · sorda'},
    {ipa:'/d/',group:'consonant',name:'D',word:'day',tip:'Oclusiva alveolar sonora.',feature:'Oclusiva · sonora'},
    {ipa:'/k/',group:'consonant',name:'K',word:'cat',tip:'Oclusiva velar sorda; el punto de articulación cambia por contexto.',feature:'Oclusiva · sorda'},
    {ipa:'/ɡ/',group:'consonant',name:'G',word:'go',tip:'Oclusiva velar sonora.',feature:'Oclusiva · sonora'},
    {ipa:'/tʃ/',group:'consonant',name:'CH',word:'chair',tip:'Africada postalveolar sorda.',feature:'Africada · sorda'},
    {ipa:'/dʒ/',group:'consonant',name:'J',word:'judge',tip:'Africada postalveolar sonora.',feature:'Africada · sonora'},
    {ipa:'/f/',group:'consonant',name:'F',word:'fine',tip:'Fricativa labiodental sorda; labio inferior contra incisivos superiores.',feature:'Fricativa · sorda'},
    {ipa:'/v/',group:'consonant',name:'V',word:'voice',tip:'Fricativa labiodental sonora.',feature:'Fricativa · sonora'},
    {ipa:'/θ/',group:'consonant',name:'TH',word:'think',tip:'Fricativa dental sorda; lengua cerca o entre los dientes.',feature:'Fricativa · sorda'},
    {ipa:'/ð/',group:'consonant',name:'TH',word:'this',tip:'Fricativa dental sonora.',feature:'Fricativa · sonora'},
    {ipa:'/s/',group:'consonant',name:'S',word:'see',tip:'Fricativa alveolar sorda; ruido de alta frecuencia.',feature:'Fricativa · sorda'},
    {ipa:'/z/',group:'consonant',name:'Z',word:'zoo',tip:'Fricativa alveolar sonora.',feature:'Fricativa · sonora'},
    {ipa:'/ʃ/',group:'consonant',name:'SH',word:'she',tip:'Fricativa postalveolar sorda; ruido más difuso que /s/.',feature:'Fricativa · sorda'},
    {ipa:'/ʒ/',group:'consonant',name:'ZH',word:'measure',tip:'Fricativa postalveolar sonora.',feature:'Fricativa · sonora'},
    {ipa:'/h/',group:'consonant',name:'H',word:'hat',tip:'Fricativa glotal sorda; su realización depende de la vocal siguiente.',feature:'Fricativa · sorda'},
    {ipa:'/m/',group:'consonant',name:'M',word:'man',tip:'Nasal bilabial sonora; resonancia nasal.',feature:'Nasal · sonora'},
    {ipa:'/n/',group:'consonant',name:'N',word:'no',tip:'Nasal alveolar sonora.',feature:'Nasal · sonora'},
    {ipa:'/ŋ/',group:'consonant',name:'NG',word:'sing',tip:'Nasal velar sonora; aparece típicamente en coda.',feature:'Nasal · sonora'},
    {ipa:'/l/',group:'consonant',name:'L',word:'light',tip:'Aproximante lateral alveolar; puede ser clara u oscura según contexto/acento.',feature:'Lateral · sonora'},
    {ipa:'/r/',group:'consonant',name:'R',word:'red',tip:'La transcripción fonémica /r/ representa normalmente una aproximante postalveolar /ɹ/ en inglés.',feature:'Aproximante · sonora'},
    {ipa:'/j/',group:'consonant',name:'Y',word:'yes',tip:'Aproximante palatal sonora.',feature:'Aproximante · sonora'},
    {ipa:'/w/',group:'consonant',name:'W',word:'we',tip:'Aproximante labiovelar sonora; redondeamiento de labios.',feature:'Aproximante · sonora'}
  ];
  var variants=[
    {ipa:'/ɝ/',group:'variant',name:'NURSE RHOTIC',word:'bird (US)',tip:'Vocal rótica tónica típica de muchos acentos norteamericanos.',feature:'Variante dialectal'},
    {ipa:'/ɚ/',group:'variant',name:'SCHWA RHOTIC',word:'teacher (US)',tip:'Vocal rótica átona, frecuente en inglés norteamericano.',feature:'Variante dialectal'},
    {ipa:'/oʊ/',group:'variant',name:'GOAT (US)',word:'go (US)',tip:'Transcripción habitual del diptongo GOAT norteamericano.',feature:'Variante dialectal'},
    {ipa:'/ɑ/',group:'variant',name:'LOT / PALM (US)',word:'hot (US)',tip:'En muchos acentos norteamericanos LOT y PALM se realizan con /ɑ/.',feature:'Fusión dialectal'},
    {ipa:'/ɔ/',group:'variant',name:'THOUGHT (US)',word:'caught (US)',tip:'Puede contrastar con /ɑ/ o fusionarse con él (cot–caught merger).',feature:'Variante dialectal'},
    {ipa:'/ʍ/',group:'variant',name:'WH',word:'which (some accents)',tip:'Aproximante labiovelar sorda, conservada en algunos acentos con distinción wine–whine.',feature:'Contraste dialectal'},
    {ipa:'/x/',group:'variant',name:'LOANWORD',word:'loch',tip:'Fricativa velar sorda marginal, presente en algunos nombres y préstamos.',feature:'Fonema marginal'}
  ];
  var inventory=phonemes.concat(variants);
  function el(tag,cls,txt){var n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n;}
  function metric(parent,label,id,unit){var b=el('div','ph-metric'),c=el('span','',label),v=el('strong','', '-- '+unit);v.id=id;b.appendChild(c);b.appendChild(v);parent.appendChild(b);}
  function build(){
    if(document.getElementById('phoneticsPanel'))return;
    panel=el('section','');panel.id='phoneticsPanel';
    var head=el('div','ph-head'),title=el('div','ph-title','Laboratorio de fonética inglesa'),status=el('div','ph-status','EN ESPERA');status.id='phStatus';head.appendChild(title);head.appendChild(status);panel.appendChild(head);
    panel.appendChild(el('div','ph-section-label','ANÁLISIS ACÚSTICO EN VIVO'));
    var grid=el('div','ph-grid');
    metric(grid,'Frecuencia fundamental · F0','phF0','Hz');metric(grid,'Primer formante · F1','phF1','Hz');metric(grid,'Segundo formante · F2','phF2','Hz');metric(grid,'Tercer formante · F3','phF3','Hz');panel.appendChild(grid);
    var vowel=el('div','ph-vowel');vowel.appendChild(el('span','','Vocal monoptonga más cercana (estimación)'));var v=el('strong','','Esperando voz…');v.id='phVowel';vowel.appendChild(v);panel.appendChild(vowel);
    var chartWrap=el('div','ph-chart-wrap');chartWrap.appendChild(el('div','ph-chart-title','Espacio vocálico aproximado · F2 horizontal / F1 vertical'));var chart=document.createElement('canvas');chart.id='phVowelChart';chart.width=320;chart.height=150;chartWrap.appendChild(chart);panel.appendChild(chartWrap);
    panel.appendChild(el('div','ph-section-label ph-inventory-heading','INVENTARIO IPA · INGLÉS'));
    panel.appendChild(el('div','ph-inventory-note','Selecciona un símbolo para consultar su articulación y una palabra de referencia.'));
    var search=el('input','ph-search');search.type='search';search.placeholder='Buscar símbolo o palabra…';search.setAttribute('aria-label','Buscar fonema');search.addEventListener('input',function(){searchTerm=this.value.toLowerCase();renderInventory();});panel.appendChild(search);
    var filters=el('div','ph-filters');
    [['all','Todos'],['vowel','Vocales'],['diphthong','Diptongos'],['consonant','Consonantes'],['variant','Variantes']].forEach(function(item){var b=el('button','ph-filter',item[1]);b.type='button';b.dataset.filter=item[0];b.addEventListener('click',function(){activeFilter=item[0];Array.prototype.forEach.call(filters.children,function(x){x.classList.toggle('active',x===b);});renderInventory();});filters.appendChild(b);});
    filters.firstChild.classList.add('active');panel.appendChild(filters);
    var list=el('div','ph-inventory');list.id='phInventory';panel.appendChild(list);
    var detail=el('div','ph-detail');detail.id='phDetail';detail.appendChild(el('div','ph-detail-placeholder','Elige un fonema del inventario.'));panel.appendChild(detail);
    panel.appendChild(el('div','ph-foot','El inventario es una guía de referencia, no un detector automático de consonantes o diptongos. La clasificación acústica en vivo actual sigue siendo orientativa y se limita a vocales monoptongas. Los inventarios y realizaciones varían según el dialecto.'));
    document.body.appendChild(panel);
    var toggle=el('button','','Fonética');toggle.id='phoneticsToggle';toggle.type='button';toggle.addEventListener('click',function(){panel.classList.toggle('ph-hidden');});document.body.appendChild(toggle);
    renderInventory();drawChart(0,0);
  }
  function renderInventory(){
    var host=document.getElementById('phInventory');if(!host)return;host.textContent='';
    var matches=inventory.filter(function(p){var groupOk=activeFilter==='all'||p.group===activeFilter;var text=(p.ipa+' '+p.name+' '+p.word+' '+p.tip+' '+p.feature).toLowerCase();return groupOk&&(!searchTerm||text.indexOf(searchTerm)>=0);});
    matches.forEach(function(p){var b=el('button','ph-phone'+(selectedPhoneme===p?' selected':''));b.type='button';b.appendChild(el('strong','ph-phone-ipa',p.ipa));b.appendChild(el('span','ph-phone-word',p.word));b.title=p.name+' · '+p.tip;b.addEventListener('click',function(){selectedPhoneme=p;renderInventory();renderDetail(p);});host.appendChild(b);});
    if(!matches.length)host.appendChild(el('div','ph-empty','No se encontraron fonemas.'));
    if(selectedPhoneme&&matches.indexOf(selectedPhoneme)<0)renderDetail(null);
  }
  function renderDetail(p){
    var host=document.getElementById('phDetail');if(!host)return;host.textContent='';
    if(!p){host.appendChild(el('div','ph-detail-placeholder','Elige un fonema del inventario.'));return;}
    host.appendChild(el('div','ph-detail-top',p.ipa+'  ·  '+p.name));host.appendChild(el('div','ph-detail-meta',p.feature));host.appendChild(el('div','ph-detail-word','Ejemplo: '+p.word));host.appendChild(el('div','ph-detail-tip',p.tip));
  }
  function smooth(key,value){if(!value||!isFinite(value))return values[key];values[key]=values[key]?values[key]*.72+value*.28:value;return values[key];}
  function estimatePitch(data,rate){var size=data.length,minLag=Math.floor(rate/350),maxLag=Math.min(Math.floor(rate/70),size-2),rms=0,i,lag,bestLag=-1,best=-1,corr;for(i=0;i<size;i++)rms+=data[i]*data[i];rms=Math.sqrt(rms/size);if(rms<.012)return 0;for(lag=minLag;lag<=maxLag;lag++){corr=0;for(i=0;i<size-lag;i++)corr+=data[i]*data[i+lag];corr/=size-lag;if(corr>best){best=corr;bestLag=lag;}}if(bestLag<0||best<.00002)return 0;return rate/bestLag;}
  function spectralPeaks(data,rate){var peaks=[],n=data.length,hzPerBin=rate/(2*n),minBin=2,i,lo,hi,bestBin,best,bands=[[200,1000],[700,3000],[1800,4500]];for(var b=0;b<bands.length;b++){lo=Math.max(minBin,Math.floor(bands[b][0]/hzPerBin));hi=Math.min(n-2,Math.ceil(bands[b][1]/hzPerBin));bestBin=-1;best=-Infinity;for(i=lo+1;i<=hi;i++){if(data[i]>data[i-1]&&data[i]>=data[i+1]&&data[i]>best){var separated=true;for(var p=0;p<peaks.length;p++)if(peaks[p]&&Math.abs(i-peaks[p].bin)*hzPerBin<240)separated=false;if(separated){best=data[i];bestBin=i;}}}peaks.push(bestBin>0?{bin:bestBin,hz:Math.round(bestBin*hzPerBin),db:best}:null);}return peaks;}
  function classify(f1,f2){if(!f1||!f2)return null;var best=null,score=Infinity;for(var i=0;i<vowelRefs.length;i++){var v=vowelRefs[i],d=Math.pow((f1-v.f1)/260,2)+Math.pow((f2-v.f2)/650,2);if(d<score){score=d;best=v;}}return score<4.8?best:null;}
  function drawChart(f1,f2){var c=document.getElementById('phVowelChart');if(!c)return;var ctx=c.getContext('2d'),w=c.width,h=c.height;ctx.clearRect(0,0,w,h);ctx.strokeStyle='rgba(255,255,255,.15)';ctx.lineWidth=1;for(var x=35;x<w-12;x+=68){ctx.beginPath();ctx.moveTo(x,12);ctx.lineTo(x,h-24);ctx.stroke();}for(var y=18;y<h-20;y+=38){ctx.beginPath();ctx.moveTo(28,y);ctx.lineTo(w-10,y);ctx.stroke();}ctx.fillStyle='#aeb8c7';ctx.font='10px Roboto';ctx.fillText('F2 →',w-42,h-7);ctx.fillText('F1 ↓',4,12);for(var i=0;i<vowelRefs.length;i++){var px=30+(vowelRefs[i].f2-700)/2100*(w-48),py=18+(vowelRefs[i].f1-250)/550*(h-48);ctx.fillStyle='rgba(180,190,205,.6)';ctx.beginPath();ctx.arc(px,py,3,0,Math.PI*2);ctx.fill();}if(f1&&f2){var mx=30+(f2-700)/2100*(w-48),my=18+(f1-250)/550*(h-48);ctx.strokeStyle='#ffd27a';ctx.lineWidth=2;ctx.beginPath();ctx.arc(mx,my,7,0,Math.PI*2);ctx.stroke();ctx.fillStyle='#ffd27a';ctx.beginPath();ctx.arc(mx,my,3,0,Math.PI*2);ctx.fill();}}
  function setText(id,text){var node=document.getElementById(id);if(node)node.textContent=text;}
  function update(node){if(!node||!panel)return;var now=performance.now();if(now-lastUpdate<90)return;lastUpdate=now;if(!timeData||timeData.length!==node.fftSize){timeData=new Float32Array(node.fftSize);freqData=new Float32Array(node.frequencyBinCount);}node.getFloatTimeDomainData(timeData);node.getFloatFrequencyData(freqData);sampleRate=node.context.sampleRate||44100;var rms=0;for(var i=0;i<timeData.length;i++)rms+=timeData[i]*timeData[i];rms=Math.sqrt(rms/timeData.length);var pitch=estimatePitch(timeData,sampleRate),peaks=spectralPeaks(freqData,sampleRate),f1=peaks[0]&&peaks[0].db>-75?peaks[0].hz:0,f2=peaks[1]&&peaks[1].db>-75?peaks[1].hz:0,f3=peaks[2]&&peaks[2].db>-75?peaks[2].hz:0,voiced=pitch>0&&rms>.012;setText('phStatus',rms>.012?(voiced?'VOZ SONORA':'SONIDO ACTIVO'):'EN ESPERA');setText('phF0',voiced?Math.round(smooth('f0',pitch))+' Hz':'—');setText('phF1',voiced&&f1?Math.round(smooth('f1',f1))+' Hz':'—');setText('phF2',voiced&&f2?Math.round(smooth('f2',f2))+' Hz':'—');setText('phF3',voiced&&f3?Math.round(smooth('f3',f3))+' Hz':'—');var candidate=voiced?classify(values.f1||f1,values.f2||f2):null;setText('phVowel',candidate?candidate.ipa+' · '+candidate.name:'No hay una vocal estable identificable');drawChart(voiced?values.f1:0,voiced?values.f2:0);}
  function init(){build();window.schoolPhoneticsUpdate=update;if(window.schoolPhoneticsAnalyser)update(window.schoolPhoneticsAnalyser);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();