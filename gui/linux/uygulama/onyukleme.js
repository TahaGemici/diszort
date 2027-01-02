// Sayfayla program arasındaki köprü.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('diszort', { postMessage: (ileti) => ipcRenderer.send('ileti', ileti) });

// Paylaşılan ekranın sesi. Chromium'un Linux'ta yakaladığında kanaldakilerin konuşması da var; burada ses programdan
// (main.js, ses.go) parça parça gelir, ekranın yanına iz olarak eklenir: sayfa için Windows'takinden farkı yok.
let parcaGeldi = () => {};
ipcRenderer.on('ses', (_, parca) => parcaGeldi(parca));

contextBridge.executeInMainWorld({
	func: (sesiAc, sesiBirak) => {
		if (!navigator.mediaDevices) return; // https olmayan, daha güvenilmeyen sayfa
		const ekraniSec = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
		navigator.mediaDevices.getDisplayMedia = async (istenen) => {
			const akis = await ekraniSec(istenen);
			const iz = new MediaStreamTrackGenerator({ kind: 'audio' });
			const yazici = iz.writable.getWriter();
			let an = 0; // µs
			const geldi = (parca) => {
				if (!parca) return yazici.close().catch(() => {}); // iz de biter
				const { buffer, byteOffset, length } = parca;
				const numberOfFrames = length / 8;
				const ses = new AudioData({ format: 'f32', sampleRate: 48000, numberOfChannels: 2, numberOfFrames, timestamp: an, data: new Float32Array(buffer, byteOffset, length / 4) });
				an += (numberOfFrames / 48000) * 1e6;
				yazici.write(ses).catch(() => {});
			};
			yazici.closed.catch(() => {}).finally(sesiBirak);
			if (await sesiAc(geldi)) akis.addTrack(iz);
			return akis;
		};
	},
	args: [
		(geldi) => {
			parcaGeldi = geldi;
			return ipcRenderer.invoke('ses-ac');
		},
		() => ipcRenderer.send('ses-birak'),
	],
});
