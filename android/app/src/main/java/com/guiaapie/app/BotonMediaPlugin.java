package com.guiaapie.app;

import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.view.KeyEvent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Captura el botón multimedia de los lentes Bluetooth y avisa a la app. */
@CapacitorPlugin(name = "BotonMedia")
public class BotonMediaPlugin extends Plugin {
    private MediaSession sesion;
    private AudioTrack silencio;
    private long ultimo = 0;

    @PluginMethod
    public void iniciar(final PluginCall call) {
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (sesion == null) {
                        sesion = new MediaSession(getContext(), "GuiaAPie");
                        sesion.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS
                                | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
                        sesion.setCallback(new MediaSession.Callback() {
                            @Override
                            public boolean onMediaButtonEvent(Intent intent) {
                                KeyEvent ev = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                                if (ev != null && ev.getAction() == KeyEvent.ACTION_DOWN
                                        && ev.getRepeatCount() == 0) {
                                    long ahora = System.currentTimeMillis();
                                    if (ahora - ultimo > 500) {
                                        ultimo = ahora;
                                        JSObject o = new JSObject();
                                        o.put("tecla", ev.getKeyCode());
                                        notifyListeners("boton", o);
                                    }
                                }
                                return true;
                            }
                        });
                        PlaybackState estado = new PlaybackState.Builder()
                                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
                                        | PlaybackState.ACTION_PLAY_PAUSE
                                        | PlaybackState.ACTION_SKIP_TO_NEXT
                                        | PlaybackState.ACTION_SKIP_TO_PREVIOUS)
                                .setState(PlaybackState.STATE_PLAYING, 0, 1f)
                                .build();
                        sesion.setPlaybackState(estado);
                        sesion.setActive(true);
                    }
                    iniciarSilencio();
                    call.resolve();
                } catch (Exception e) {
                    call.reject("No se pudo iniciar el botón: " + e.getMessage());
                }
            }
        });
    }

    /** Un audio silencioso en bucle mantiene la sesión como la activa para recibir el botón. */
    private void iniciarSilencio() {
        if (silencio != null) return;
        int tasa = 8000;
        byte[] buf = new byte[tasa * 2];
        silencio = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build())
                .setAudioFormat(new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(tasa)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build())
                .setBufferSizeInBytes(buf.length)
                .setTransferMode(AudioTrack.MODE_STATIC)
                .build();
        silencio.write(buf, 0, buf.length);
        silencio.setLoopPoints(0, tasa, -1);
        silencio.play();
    }

    @Override
    protected void handleOnDestroy() {
        if (silencio != null) { silencio.release(); silencio = null; }
        if (sesion != null) { sesion.release(); sesion = null; }
    }
}
