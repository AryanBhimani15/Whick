// Listens to what the PC is playing so the lyrics window can move with the
// music. Only two numbers leave this file, about forty times a second: how
// loud the bass is and how loud everything is. No sound is stored or sent
// anywhere.

use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use tauri::AppHandle;

/// Tells the listening thread to stop. `None` while nothing is listening.
static STOP: Mutex<Option<Sender<()>>> = Mutex::new(None);

/// Start sending "audio" events to the windows. Safe to call twice.
#[tauri::command]
pub fn audio_start(app: AppHandle) {
    let mut stop = STOP.lock().unwrap_or_else(|e| e.into_inner());
    if stop.is_some() {
        return;
    }
    let (tx, rx) = channel::<()>();
    *stop = Some(tx);
    std::thread::spawn(move || {
        if let Err(e) = imp::listen(app, rx) {
            eprintln!("wick: not listening to the music: {e}");
        }
        // Whatever ended the listening, allow it to be started again.
        *STOP.lock().unwrap_or_else(|e| e.into_inner()) = None;
    });
}

#[tauri::command]
pub fn audio_stop() {
    if let Some(tx) = STOP.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = tx.send(());
    }
}

#[cfg(windows)]
mod imp {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use std::sync::mpsc::Receiver;
    use tauri::{AppHandle, Emitter};

    const BASS_HZ: f32 = 150.0;
    const REPORTS_PER_SECOND: f32 = 40.0;

    /// Turns a stream of samples into bass and overall loudness reports.
    struct Meter {
        app: AppHandle,
        channels: usize,
        smooth: f32, // how far the bass filter moves toward each new sample
        low: f32,    // the bass filter's current value
        bass_sum: f32,
        all_sum: f32,
        count: usize,
        per_report: usize,
    }

    impl Meter {
        fn new(app: AppHandle, channels: usize, sample_rate: f32) -> Self {
            Meter {
                app,
                channels: channels.max(1),
                smooth: 1.0 - (-std::f32::consts::TAU * BASS_HZ / sample_rate).exp(),
                low: 0.0,
                bass_sum: 0.0,
                all_sum: 0.0,
                count: 0,
                per_report: (sample_rate / REPORTS_PER_SECOND).max(1.0) as usize,
            }
        }

        fn feed(&mut self, frames: impl Iterator<Item = f32>) {
            for mono in frames {
                self.low += (mono - self.low) * self.smooth;
                self.bass_sum += self.low * self.low;
                self.all_sum += mono * mono;
                self.count += 1;
                if self.count >= self.per_report {
                    let n = self.count as f32;
                    let bass = (self.bass_sum / n).sqrt();
                    let all = (self.all_sum / n).sqrt();
                    let _ = self.app.emit("audio", [bass, all]);
                    self.bass_sum = 0.0;
                    self.all_sum = 0.0;
                    self.count = 0;
                }
            }
        }
    }

    /// Runs until `stop` hears something or its sender is dropped.
    pub fn listen(app: AppHandle, stop: Receiver<()>) -> Result<(), String> {
        // Asking Windows to record from a playback device gives back what
        // that device is playing.
        let device = cpal::default_host()
            .default_output_device()
            .ok_or("no playback device")?;
        let supported = device.default_output_config().map_err(|e| e.to_string())?;
        let format = supported.sample_format();
        let config: cpal::StreamConfig = supported.into();
        let channels = config.channels as usize;
        let mut meter = Meter::new(app, channels, config.sample_rate.0 as f32);
        let on_error = |e| eprintln!("wick: audio stream: {e}");

        let stream = match format {
            cpal::SampleFormat::F32 => device.build_input_stream(
                &config,
                move |data: &[f32], _: &cpal::InputCallbackInfo| {
                    let ch = meter.channels;
                    meter.feed(data.chunks(ch).map(|f| f.iter().sum::<f32>() / ch as f32));
                },
                on_error,
                None,
            ),
            cpal::SampleFormat::I16 => device.build_input_stream(
                &config,
                move |data: &[i16], _: &cpal::InputCallbackInfo| {
                    let ch = meter.channels;
                    meter.feed(
                        data.chunks(ch)
                            .map(|f| f.iter().map(|&s| s as f32 / 32768.0).sum::<f32>() / ch as f32),
                    );
                },
                on_error,
                None,
            ),
            other => return Err(format!("unsupported sample format {other:?}")),
        }
        .map_err(|e| e.to_string())?;

        stream.play().map_err(|e| e.to_string())?;
        let _ = stop.recv();
        Ok(())
    }
}

#[cfg(not(windows))]
mod imp {
    use std::sync::mpsc::Receiver;
    use tauri::AppHandle;

    pub fn listen(_app: AppHandle, _stop: Receiver<()>) -> Result<(), String> {
        Err("only available on Windows".into())
    }
}
