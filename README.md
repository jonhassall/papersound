# PaperSound

Encode any audio file into a printable spectrogram strip. Play it back by pointing a camera at the printed paper.

Inspired by the [Phonopaper](http://www.warmplace.ru/soft/phonopaper/) concept.

---

## Quick start

### Requirements

- **Node.js** ≥ 18
- **ffmpeg** — must be on your system PATH

  - **Windows**: [Download ffmpeg](https://ffmpeg.org/download.html) and add the `bin/` folder to PATH
  - **macOS**: `brew install ffmpeg`
  - **Linux**: `sudo apt install ffmpeg` / `sudo dnf install ffmpeg`

### Install & run

```bash
cd papersound
npm install

# Configure (optional — defaults are fine for local use)
copy .env.example .env      # Windows
# cp .env.example .env      # macOS / Linux
# Edit .env to set PORT or FFMPEG_PATH if needed

npm start
```

Open **http://localhost:3000** in your browser.

- **Encoder** (`/`): Drop any audio file → download a printable PNG strip
- **Decoder** (`/decoder`): Upload a photo of the strip or scan it live with your camera

---

## Usage

### Web encoder (browser)

1. Go to `http://localhost:3000`
2. Drop or select an audio file (WAV, MP3, OGG, FLAC, AAC, M4A, OPUS…)
3. Choose **Browser** mode (uses Web Audio API — no upload) or **Server** mode (uploads to the server, uses ffmpeg — supports all formats)
4. Adjust options (max frequency, FFT size, hop size)
5. Click **Generate strip** → preview appears → click **Download PNG**
6. Print the PNG in landscape at 100% scale, highest DPI available

### Web decoder (browser)

**Photo mode**:
1. Print the PNG strip from the encoder
2. Photograph it with your phone or scan it
3. Go to `http://localhost:3000/decoder`
4. Drop the photo onto the page
5. The QR code in the image is read automatically for alignment; audio plays back

**Live camera mode**:
1. Print and prop up the strip, or display it on a screen
2. Click **Start camera** → allow camera access
3. Point the camera at the printed strip
4. Adjust the **speed slider** to match how fast you're scrolling the strip past the camera
5. Audio synthesizes in real-time via additive synthesis

### CLI encoder

Converts any audio file ffmpeg can read:

```bash
node encode-cli.js input.mp3 output.png
node encode-cli.js input.wav output.png --fmax 8000 --hop 256
```

Options:

| Flag | Default | Description |
|------|---------|-------------|
| `--fft` | 2048 | FFT window size (power of 2) |
| `--hop` | 512  | Hop size between frames |
| `--fmin` | 20  | Minimum frequency (Hz) |
| `--fmax` | 16000 | Maximum frequency (Hz) |

### API endpoint

```
POST /api/encode
Content-Type: multipart/form-data
Field: file  (any audio file)

Query params (optional):
  ?fft=2048&hop=512&fmin=20&fmax=16000

Response: image/png  (Content-Disposition: attachment)
```

Example with curl:

```bash
curl -F "file=@mysong.mp3" "http://localhost:3000/api/encode?fmax=8000" --output strip.png
```

---

## Configuration (.env)

Copy `.env.example` to `.env` and edit as needed:

```
PORT=3000

# Optional: path to ffmpeg if not on system PATH
# FFMPEG_PATH=C:\ffmpeg\bin\ffmpeg.exe
```

You can also pass the port as a CLI argument: `node server.js 8080`

---

## nginx reverse proxy

An example nginx config is provided in `nginx.conf.example`.

Quick setup on Linux:

```bash
# 1. Copy the config
sudo cp nginx.conf.example /etc/nginx/sites-available/papersound

# 2. Edit server_name and proxy_pass port to match your .env PORT
sudo nano /etc/nginx/sites-available/papersound

# 3. Enable the site
sudo ln -s /etc/nginx/sites-available/papersound /etc/nginx/sites-enabled/

# 4. Test and reload
sudo nginx -t && sudo systemctl reload nginx

# 5. (Recommended) Get a free TLS certificate
sudo certbot --nginx -d yourdomain.com
```

For HTTPS, uncomment the `server { listen 443 ... }` block in the config after running certbot.

Key settings in the example config:
- `client_max_body_size 200M` — matches the 200 MB upload limit in `server.js`
- `proxy_read_timeout 300s` — allows time for ffmpeg to process large files
- `X-Forwarded-For` / `X-Forwarded-Proto` headers forwarded for correct client IP logging

---

## How it works

### Encoding

1. Audio is decoded to mono 32-bit float PCM at 44 100 Hz
2. A Short-Time Fourier Transform (STFT) is computed with a Hann window
3. Each STFT frame becomes one pixel column in the image (hop = 512 samples ≈ 11.6 ms per column)
4. Frequency bins (20 Hz–16 kHz) map linearly to pixel rows (top = high freq, bottom = low freq)
5. Magnitude (in dB) maps to pixel brightness (0 = silence, 255 = peak)
6. A QR code carrying the metadata JSON is stamped in the left 128 px of the strip
7. A timing ruler (alternating black/white ticks, one per second) runs along the top 8 px

### Decoding — photo mode

1. jsQR reads the QR code → parses metadata (duration, sample rate, FFT params, …)
2. The QR corner coordinates are used to compute a perspective-correction homography
3. The rectified image is sliced into spectrogram columns
4. Griffin-Lim (15 iterations by default) reconstructs the lost phase information
5. Audio is played via Web Audio API

### Decoding — live camera

1. Camera video is captured frame-by-frame
2. jsQR runs every ~150 ms to detect the strip and load its spectrogram
3. A column index advances at a user-controlled speed
4. `synthesizeFrame()` picks the strongest frequency partials for each column
5. An **AudioWorklet** (`papersound-synth`) synthesizes sine waves in real-time with smooth gain transitions

---

## Image format reference

| Region | Position | Description |
|--------|----------|-------------|
| Border | 2 px frame | Black border |
| QR code | x: 2–129, y: 2–129 | 128×128 metadata QR |
| Ruler | Top 8 rows of spectro area | Alternating ticks (1/sec) |
| Spectrogram | x: 131+, y: 10–257 | Grayscale amplitude, 256 rows |

QR metadata JSON:
```json
{ "v": 1, "dur": 4.5, "sr": 44100, "f0": 20, "f1": 16000, "fft": 2048, "hop": 512, "cols": 1650, "h": 256 }
```

---

## Printing tips

- Print **landscape**, **100% scale** (disable "fit to page")
- Use the **highest DPI** your printer supports
- At 300 dpi on A4/Letter: strip is ~37 seconds of audio
- For longer recordings, split the audio into segments before encoding
- High-contrast printing improves QR code detection

---

## Project structure

```
papersound/
├── .env.example            Environment variable template
├── nginx.conf.example      nginx reverse-proxy example config
├── shared/
│   ├── fft.js              Pure-JS Cooley-Tukey FFT (isomorphic)
│   └── core.js             Encode / decode / synthesis (isomorphic)
├── public/
│   ├── encoder.html        Web encoder UI
│   ├── decoder.html        Web decoder UI
│   └── worklet/
│       └── synth-processor.js  AudioWorklet for live synthesis
├── lib/
│   └── ffmpeg-to-pcm.js    ffmpeg → raw PCM helper (Node only)
├── server.js               Express server
├── encode-cli.js           CLI encoder
└── package.json
```

---

## License

MIT
