// Encodes raw top-down BGRA frames from stdin into an H.264 MP4
// using the Windows Media Foundation sink writer. No third-party binaries.
using System;
using System.IO;
using System.Runtime.InteropServices;

[ComImport, Guid("3137f1cd-fe5e-4805-a5d8-fb477448cb3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMFSinkWriter {
    void AddStream(IMFMediaType targetMediaType, out int streamIndex);
    void SetInputMediaType(int streamIndex, IMFMediaType inputMediaType, IntPtr encodingParameters);
    void BeginWriting();
    void WriteSample(int streamIndex, IMFSample sample);
    void SendStreamTick(int streamIndex, long timestamp);
    void PlaceMarker(int streamIndex, IntPtr context);
    void NotifyEndOfSegment(int streamIndex);
    void Flush(int streamIndex);
    void Done();
}

[ComImport, Guid("2cd2d921-c447-44a7-a13c-4adabfc247e3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMFAttributes {
    void GetItem(ref Guid key, IntPtr value);
    void GetItemType(ref Guid key, out int type);
    void CompareItem(ref Guid key, IntPtr value, out int result);
    void Compare(IntPtr theirs, int matchType, out int result);
    void GetUINT32(ref Guid key, out int value);
    void GetUINT64(ref Guid key, out long value);
    void GetDouble(ref Guid key, out double value);
    void GetGUID(ref Guid key, out Guid value);
    void GetStringLength(ref Guid key, out int length);
    void GetString(ref Guid key, IntPtr buffer, int size, out int length);
    void GetAllocatedString(ref Guid key, out IntPtr buffer, out int length);
    void GetBlobSize(ref Guid key, out int size);
    void GetBlob(ref Guid key, IntPtr buffer, int size, out int blobSize);
    void GetAllocatedBlob(ref Guid key, out IntPtr buffer, out int size);
    void GetUnknown(ref Guid key, ref Guid iid, out IntPtr ppv);
    void SetItem(ref Guid key, IntPtr value);
    void DeleteItem(ref Guid key);
    void DeleteAllItems();
    void SetUINT32(ref Guid key, int value);
    void SetUINT64(ref Guid key, long value);
    void SetDouble(ref Guid key, double value);
    void SetGUID(ref Guid key, ref Guid value);
}

[ComImport, Guid("44ae0fa8-ea31-4109-8d2e-4cae4997c555"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMFMediaType { }

[ComImport, Guid("c40a00f2-b93a-4d80-ae8c-5a1c634f58e4"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMFSample {
    void GetItem(IntPtr a, IntPtr b);
    void GetItemType(IntPtr a, IntPtr b);
    void CompareItem(IntPtr a, IntPtr b, IntPtr c);
    void Compare(IntPtr a, int b, IntPtr c);
    void GetUINT32(IntPtr a, IntPtr b);
    void GetUINT64(IntPtr a, IntPtr b);
    void GetDouble(IntPtr a, IntPtr b);
    void GetGUID(IntPtr a, IntPtr b);
    void GetStringLength(IntPtr a, IntPtr b);
    void GetString(IntPtr a, IntPtr b, int c, IntPtr d);
    void GetAllocatedString(IntPtr a, IntPtr b, IntPtr c);
    void GetBlobSize(IntPtr a, IntPtr b);
    void GetBlob(IntPtr a, IntPtr b, int c, IntPtr d);
    void GetAllocatedBlob(IntPtr a, IntPtr b, IntPtr c);
    void GetUnknown(IntPtr a, ref Guid b, IntPtr c);
    void SetItem(IntPtr a, IntPtr b);
    void DeleteItem(IntPtr a);
    void DeleteAllItems();
    void SetUINT32(IntPtr a, int b);
    void SetUINT64(IntPtr a, long b);
    void SetDouble(IntPtr a, double b);
    void SetGUID(IntPtr a, ref Guid b);
    void SetString(IntPtr a, IntPtr b);
    void SetBlob(IntPtr a, IntPtr b, int c);
    void SetUnknown(IntPtr a, IntPtr b);
    void LockStore();
    void UnlockStore();
    void GetCount(IntPtr a);
    void GetItemByIndex(int a, IntPtr b, IntPtr c);
    void CopyAllItems(IntPtr a);
    void GetSampleFlags(out int flags);
    void SetSampleFlags(int flags);
    void GetSampleTime(out long time);
    void SetSampleTime(long time);
    void GetSampleDuration(out long duration);
    void SetSampleDuration(long duration);
    void GetBufferCount(out int count);
    void GetBufferByIndex(int index, out IMFMediaBuffer buffer);
    void ConvertToContiguousBuffer(out IMFMediaBuffer buffer);
    void AddBuffer(IMFMediaBuffer buffer);
}

[ComImport, Guid("70ae66f2-c809-4e4f-8915-bdcb406b7993"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMFSourceReader {
    void GetStreamSelection(int stream, out int selected);
    void SetStreamSelection(int stream, int selected);
    void GetNativeMediaType(int stream, int index, out IMFAttributes type);
    void GetCurrentMediaType(int stream, out IMFAttributes type);
    void SetCurrentMediaType(int stream, IntPtr reserved, IMFMediaType type);
    void SetCurrentPosition(ref Guid timeFormat, IntPtr position);
    [PreserveSig]
    int ReadSample(int stream, int control, IntPtr actual, out int flags, out long time, out IntPtr sample);
    void Flush(int stream);
    void GetServiceForStream(int stream, ref Guid service, ref Guid iid, out IntPtr punk);
    void GetPresentationAttribute(int stream, ref Guid attr, IntPtr value);
}

[ComImport, Guid("045fa593-8799-42b8-bc8d-8968c6453507"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMFMediaBuffer {
    void Lock(out IntPtr buffer, out int maxLength, out int currentLength);
    void Unlock();
    void GetCurrentLength(out int length);
    void SetCurrentLength(int length);
    void GetMaxLength(out int length);
}

static class Program {
    const int MfVersion = 0x00020070;

    static readonly Guid MajorType = new Guid("48eba18e-f8c9-4687-bf11-0a74c9f96a8f");
    static readonly Guid SubType = new Guid("f7e34c9a-42e8-4714-b74b-cb29d72c35e5");
    static readonly Guid AvgBitrate = new Guid("20332624-fb0d-4d9e-bd0d-cbf6786c102e");
    static readonly Guid FrameSize = new Guid("1652c33d-d6b2-4012-b834-72030849a37d");
    static readonly Guid FrameRate = new Guid("c459a2e8-3d2c-4e44-b132-fee5156c7bb0");
    static readonly Guid PixelAspect = new Guid("c6376a1e-8d0a-4027-be45-6d9a0ad39bb6");
    static readonly Guid Interlace = new Guid("e2724bb8-e676-4806-b4b2-a8d6efb44ccd");
    static readonly Guid DefaultStride = new Guid("644b4e48-1e02-4516-b0eb-c01ca9d49ac6");
    static readonly Guid Video = new Guid("73646976-0000-0010-8000-00aa00389b71");
    static readonly Guid H264 = new Guid("34363248-0000-0010-8000-00aa00389b71");
    static readonly Guid Rgb32 = new Guid("00000016-0000-0010-8000-00aa00389b71");
    static readonly Guid Audio = new Guid("73647561-0000-0010-8000-00aa00389b71");
    static readonly Guid Pcm = new Guid("00000001-0000-0010-8000-00aa00389b71");
    static readonly Guid Aac = new Guid("00001610-0000-0010-8000-00aa00389b71");
    static readonly Guid ChannelKey = new Guid("37e48bf5-645e-4c5b-89de-ada9e29b696a");
    static readonly Guid SampleRate = new Guid("5faeeae7-0290-4c31-9e8a-c534f68d9dba");
    static readonly Guid Bits = new Guid("f2deb57f-40fa-4764-aa33-ed4f2d1ff669");
    static readonly Guid BlockAlign = new Guid("322de230-9eeb-43bd-ab7a-ff412251541d");
    static readonly Guid AvgBytes = new Guid("1aab75c8-cfef-451c-ab95-ac034b8e1731");
    static readonly Guid AacPayload = new Guid("bfbabe79-7434-4d1c-94f0-72a3b9e17188");

    [DllImport("mfplat.dll")] static extern int MFStartup(int version, int flags);
    [DllImport("mfplat.dll")] static extern int MFShutdown();
    [DllImport("mfplat.dll")] static extern int MFCreateMediaType(out IMFAttributes type);
    [DllImport("mfplat.dll")] static extern int MFCreateSample(out IMFSample sample);
    [DllImport("mfplat.dll")] static extern int MFCreateMemoryBuffer(int maxLength, out IMFMediaBuffer buffer);
    [DllImport("mfreadwrite.dll", CharSet = CharSet.Unicode)]
    static extern int MFCreateSinkWriterFromURL(string url, IntPtr stream, IntPtr attributes, out IMFSinkWriter writer);
    [DllImport("mfreadwrite.dll", CharSet = CharSet.Unicode)]
    static extern int MFCreateSourceReaderFromURL(string url, IntPtr attributes, out IMFSourceReader reader);
    [DllImport("ole32.dll")] static extern int CoInitializeEx(IntPtr reserved, uint coinit);
    [DllImport("ole32.dll")] static extern void CoUninitialize();

    static int Main(string[] args) {
        if (args.Length != 4 && args.Length != 6) {
            Console.Error.WriteLine("usage: h264writer <out.mp4> <width> <height> <fps> [audio seconds]");
            return 2;
        }
        string output = args[0];
        int width = int.Parse(args[1]);
        int height = int.Parse(args[2]);
        int fps = int.Parse(args[3]);
        string audioPath = args.Length == 6 ? args[4] : "";
        double audioSeconds = args.Length == 6 ? double.Parse(args[5], System.Globalization.CultureInfo.InvariantCulture) : 0;
        if (width < 2 || height < 2 || width % 2 != 0 || height % 2 != 0 || fps < 1) {
            Console.Error.WriteLine("width and height must be even and at least 2");
            return 2;
        }
        int frameBytes = width * height * 4;
        CoInitializeEx(IntPtr.Zero, 0);
        Check(MFStartup(MfVersion, 0), "MFStartup");
        IMFSinkWriter writer = null;
        try {
            PcmAudio audio = null;
            if (audioPath.Length > 0) audio = PcmAudio.Load(audioPath, audioSeconds);
            int bitrate = Math.Max(1500000, width * height * fps / 6);
            IMFAttributes outType = MediaType(true, width, height, fps, bitrate);
            IMFAttributes inType = MediaType(false, width, height, fps, 0);
            Check(MFCreateSinkWriterFromURL(output, IntPtr.Zero, IntPtr.Zero, out writer), "MFCreateSinkWriterFromURL");
            int stream;
            writer.AddStream(AsMediaType(outType), out stream);
            writer.SetInputMediaType(stream, AsMediaType(inType), IntPtr.Zero);
            int audioStream = -1;
            if (audio != null) {
                writer.AddStream(AsMediaType(audio.Encoded), out audioStream);
                writer.SetInputMediaType(audioStream, AsMediaType(audio.PcmType), IntPtr.Zero);
            }
            writer.BeginWriting();
            Marshal.ReleaseComObject(outType);
            Marshal.ReleaseComObject(inType);

            Stream stdin = Console.OpenStandardInput();
            byte[] frame = new byte[frameBytes];
            long tick = 10000000L / fps;
            int index = 0;
            while (ReadExact(stdin, frame)) {
                IMFMediaBuffer buffer;
                Check(MFCreateMemoryBuffer(frameBytes, out buffer), "MFCreateMemoryBuffer");
                IntPtr ptr;
                int max, cur;
                buffer.Lock(out ptr, out max, out cur);
                Marshal.Copy(frame, 0, ptr, frameBytes);
                buffer.Unlock();
                buffer.SetCurrentLength(frameBytes);
                IMFSample sample;
                Check(MFCreateSample(out sample), "MFCreateSample");
                sample.AddBuffer(buffer);
                sample.SetSampleTime(index * tick);
                sample.SetSampleDuration(tick);
                writer.WriteSample(stream, sample);
                Marshal.ReleaseComObject(sample);
                Marshal.ReleaseComObject(buffer);
                if (audio != null) audio.WriteSlice(writer, audioStream, index * tick, tick);
                index++;
            }
            if (index == 0) {
                Console.Error.WriteLine("no frames");
                return 3;
            }
            if (audio != null) Console.Error.WriteLine("audio=aac");
            writer.Done();
            Marshal.ReleaseComObject(writer);
            writer = null;
            Console.Error.WriteLine("frames=" + index);
            return 0;
        } catch (Exception ex) {
            Console.Error.WriteLine(ex.Message);
            return 1;
        } finally {
            if (writer != null) {
                try { Marshal.ReleaseComObject(writer); } catch { }
            }
            MFShutdown();
            CoUninitialize();
        }
    }

    static long Pack(int high, int low) {
        return ((long)(uint)high << 32) | (uint)low;
    }

    static IMFMediaType AsMediaType(IMFAttributes attributes) {
        IntPtr unknown = Marshal.GetIUnknownForObject(attributes);
        object media = Marshal.GetObjectForIUnknown(unknown);
        Marshal.Release(unknown);
        return (IMFMediaType)media;
    }

    static IMFAttributes MediaType(bool compressed, int width, int height, int fps, int bitrate) {
        IMFAttributes type;
        Check(MFCreateMediaType(out type), "MFCreateMediaType");
        Guid video = Video;
        Guid major = MajorType;
        Guid subKey = SubType;
        Guid codec = compressed ? H264 : Rgb32;
        Guid size = FrameSize;
        Guid rate = FrameRate;
        Guid aspect = PixelAspect;
        Guid lace = Interlace;
        type.SetGUID(ref major, ref video);
        type.SetGUID(ref subKey, ref codec);
        type.SetUINT64(ref size, Pack(width, height));
        type.SetUINT64(ref rate, Pack(fps, 1));
        type.SetUINT64(ref aspect, Pack(1, 1));
        type.SetUINT32(ref lace, 2);
        if (compressed) {
            Guid bit = AvgBitrate;
            type.SetUINT32(ref bit, bitrate);
        } else {
            Guid stride = DefaultStride;
            type.SetUINT32(ref stride, width * 4);
        }
        return type;
    }

    static bool ReadExact(Stream stream, byte[] buffer) {
        int offset = 0;
        while (offset < buffer.Length) {
            int read = stream.Read(buffer, offset, buffer.Length - offset);
            if (read == 0) {
                if (offset == 0) return false;
                throw new InvalidOperationException("truncated frame");
            }
            offset += read;
        }
        return true;
    }

    static void Check(int hr, string what) {
        if (hr < 0) throw new InvalidOperationException(what + " 0x" + hr.ToString("X8"));
    }

    sealed class PcmAudio {
        public byte[] Data;
        public int Rate;
        public int Channels;
        public int Block;
        public double Seconds;
        public IMFAttributes PcmType;
        public IMFAttributes Encoded;

        public static PcmAudio Load(string path, double seconds) {
            if (seconds <= 0) throw new InvalidOperationException("Длина музыки должна быть больше нуля.");
            IMFSourceReader reader;
            Check(MFCreateSourceReaderFromURL(path, IntPtr.Zero, out reader), "Не открылась музыка");
            const int all = unchecked((int)0xFFFFFFFE);
            const int firstAudio = unchecked((int)0xFFFFFFFD);
            reader.SetStreamSelection(all, 0);
            reader.SetStreamSelection(firstAudio, 1);

            IMFAttributes want;
            Check(MFCreateMediaType(out want), "pcm");
            Guid major = MajorType;
            Guid audio = Audio;
            Guid sub = SubType;
            Guid pcm = Pcm;
            want.SetGUID(ref major, ref audio);
            want.SetGUID(ref sub, ref pcm);
            reader.SetCurrentMediaType(firstAudio, IntPtr.Zero, AsMediaType(want));

            IMFAttributes current;
            reader.GetCurrentMediaType(firstAudio, out current);
            Guid channelsKey = ChannelKey;
            Guid rateKey = SampleRate;
            Guid bitsKey = Bits;
            int channels;
            int rate;
            int bits;
            current.GetUINT32(ref channelsKey, out channels);
            current.GetUINT32(ref rateKey, out rate);
            current.GetUINT32(ref bitsKey, out bits);
            if (bits != 16 || channels < 1 || channels > 2 || rate < 8000) {
                throw new InvalidOperationException("Музыка прочиталась в необычном формате. Подойдут mp3, m4a и wav.");
            }
            int block = channels * 2;
            int need = (int)(rate * (double)block * seconds);
            need -= need % block;
            var data = new MemoryStream();
            while (data.Length < need) {
                int flags;
                long time;
                IntPtr samplePtr;
                int hr = reader.ReadSample(firstAudio, 0, IntPtr.Zero, out flags, out time, out samplePtr);
                if (hr < 0) throw new InvalidOperationException("Чтение музыки 0x" + hr.ToString("X8"));
                bool end = (flags & 1) != 0;
                if (samplePtr == IntPtr.Zero) {
                    if (end) break;
                    continue;
                }
                IMFSample sample = (IMFSample)Marshal.GetObjectForIUnknown(samplePtr);
                Marshal.Release(samplePtr);
                IMFMediaBuffer buffer;
                sample.ConvertToContiguousBuffer(out buffer);
                IntPtr ptr;
                int max;
                int cur;
                buffer.Lock(out ptr, out max, out cur);
                byte[] chunk = new byte[cur];
                Marshal.Copy(ptr, chunk, 0, cur);
                buffer.Unlock();
                data.Write(chunk, 0, cur);
                Marshal.ReleaseComObject(buffer);
                Marshal.ReleaseComObject(sample);
                if (end) break;
            }
            Marshal.ReleaseComObject(reader);
            byte[] pcmBytes = data.ToArray();
            if (pcmBytes.Length > need) {
                byte[] cut = new byte[need];
                Buffer.BlockCopy(pcmBytes, 0, cut, 0, need);
                pcmBytes = cut;
            } else if (pcmBytes.Length < need) {
                byte[] padded = new byte[need];
                Buffer.BlockCopy(pcmBytes, 0, padded, 0, pcmBytes.Length);
                pcmBytes = padded;
            }
            if (pcmBytes.Length == 0) throw new InvalidOperationException("В музыкальном файле нет звука.");

            IMFAttributes encoded;
            Check(MFCreateMediaType(out encoded), "aac");
            Guid aac = Aac;
            Guid ch = ChannelKey;
            Guid sr = SampleRate;
            Guid bitKey = Bits;
            Guid align = BlockAlign;
            Guid avg = AvgBytes;
            Guid payload = AacPayload;
            encoded.SetGUID(ref major, ref audio);
            encoded.SetGUID(ref sub, ref aac);
            encoded.SetUINT32(ref ch, channels);
            encoded.SetUINT32(ref sr, rate);
            encoded.SetUINT32(ref bitKey, 16);
            encoded.SetUINT32(ref align, 1);
            encoded.SetUINT32(ref avg, 16000);
            encoded.SetUINT32(ref payload, 0);
            return new PcmAudio {
                Data = pcmBytes,
                Rate = rate,
                Channels = channels,
                Block = block,
                Seconds = seconds,
                PcmType = current,
                Encoded = encoded,
            };
        }

        public void WriteSlice(IMFSinkWriter writer, int stream, long time, long duration) {
            long bytesPerSecond = (long)Rate * Block;
            int start = (int)(time * bytesPerSecond / 10000000L);
            int end = (int)((time + duration) * bytesPerSecond / 10000000L);
            start -= start % Block;
            end -= end % Block;
            if (start < 0) start = 0;
            if (end > Data.Length) end = Data.Length;
            if (end <= start) return;
            int count = end - start;
            IMFMediaBuffer buffer;
            Check(MFCreateMemoryBuffer(count, out buffer), "audio buffer");
            IntPtr ptr;
            int max;
            int cur;
            buffer.Lock(out ptr, out max, out cur);
            Marshal.Copy(Data, start, ptr, count);
            FadeTail(ptr, count, time);
            buffer.Unlock();
            buffer.SetCurrentLength(count);
            IMFSample sample;
            Check(MFCreateSample(out sample), "audio sample");
            sample.AddBuffer(buffer);
            sample.SetSampleTime(time);
            sample.SetSampleDuration(duration);
            writer.WriteSample(stream, sample);
            Marshal.ReleaseComObject(sample);
            Marshal.ReleaseComObject(buffer);
        }

        void FadeTail(IntPtr ptr, int count, long time) {
            double fade = 2;
            if (Seconds <= fade) fade = Seconds * 0.35;
            double fadeStart = Seconds - fade;
            double t0 = time / 10000000.0;
            if (t0 + 0.05 < fadeStart) return;
            int samples = count / 2;
            short[] pcm = new short[samples];
            Marshal.Copy(ptr, pcm, 0, samples);
            for (int i = 0; i < samples; i += Channels) {
                double at = t0 + (i / Channels) / (double)Rate;
                if (at <= fadeStart) continue;
                double gain = Math.Max(0, 1 - (at - fadeStart) / fade);
                for (int channel = 0; channel < Channels && i + channel < samples; channel++) {
                    pcm[i + channel] = (short)(pcm[i + channel] * gain);
                }
            }
            Marshal.Copy(pcm, 0, ptr, samples);
        }
    }
}
