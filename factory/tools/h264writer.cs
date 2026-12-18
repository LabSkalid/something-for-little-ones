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

    [DllImport("mfplat.dll")] static extern int MFStartup(int version, int flags);
    [DllImport("mfplat.dll")] static extern int MFShutdown();
    [DllImport("mfplat.dll")] static extern int MFCreateMediaType(out IntPtr type);
    [DllImport("mfplat.dll")] static extern int MFCreateSample(out IMFSample sample);
    [DllImport("mfplat.dll")] static extern int MFCreateMemoryBuffer(int maxLength, out IMFMediaBuffer buffer);
    [DllImport("mfreadwrite.dll", CharSet = CharSet.Unicode)]
    static extern int MFCreateSinkWriterFromURL(string url, IntPtr stream, IntPtr attributes, out IMFSinkWriter writer);
    [DllImport("mfplat.dll")] static extern int MFSetAttributeGUID(IntPtr attr, ref Guid key, ref Guid value);
    [DllImport("mfplat.dll")] static extern int MFSetAttributeUINT32(IntPtr attr, ref Guid key, int value);
    [DllImport("mfplat.dll")] static extern int MFSetAttributeSize(IntPtr attr, ref Guid key, int width, int height);
    [DllImport("mfplat.dll")] static extern int MFSetAttributeRatio(IntPtr attr, ref Guid key, int num, int den);
    [DllImport("ole32.dll")] static extern int CoInitializeEx(IntPtr reserved, uint coinit);
    [DllImport("ole32.dll")] static extern void CoUninitialize();

    static int Main(string[] args) {
        if (args.Length != 4) {
            Console.Error.WriteLine("usage: h264writer <out.mp4> <width> <height> <fps>");
            return 2;
        }
        string output = args[0];
        int width = int.Parse(args[1]);
        int height = int.Parse(args[2]);
        int fps = int.Parse(args[3]);
        if (width < 2 || height < 2 || width % 2 != 0 || height % 2 != 0 || fps < 1) {
            Console.Error.WriteLine("width and height must be even and at least 2");
            return 2;
        }
        int frameBytes = width * height * 4;
        CoInitializeEx(IntPtr.Zero, 0);
        Check(MFStartup(MfVersion, 0), "MFStartup");
        IMFSinkWriter writer = null;
        try {
            int bitrate = Math.Max(1500000, width * height * fps / 6);
            IntPtr outType = MediaType(true, width, height, fps, bitrate);
            IntPtr inType = MediaType(false, width, height, fps, 0);
            Check(MFCreateSinkWriterFromURL(output, IntPtr.Zero, IntPtr.Zero, out writer), "MFCreateSinkWriterFromURL");
            int stream;
            writer.AddStream((IMFMediaType)Marshal.GetObjectForIUnknown(outType), out stream);
            writer.SetInputMediaType(stream, (IMFMediaType)Marshal.GetObjectForIUnknown(inType), IntPtr.Zero);
            writer.BeginWriting();
            Marshal.Release(outType);
            Marshal.Release(inType);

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
                index++;
            }
            if (index == 0) {
                Console.Error.WriteLine("no frames");
                return 3;
            }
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

    static IntPtr MediaType(bool compressed, int width, int height, int fps, int bitrate) {
        IntPtr type;
        Check(MFCreateMediaType(out type), "MFCreateMediaType");
        Guid video = Video;
        Guid major = MajorType;
        Guid subKey = SubType;
        Guid codec = compressed ? H264 : Rgb32;
        Guid size = FrameSize;
        Guid rate = FrameRate;
        Guid aspect = PixelAspect;
        Guid lace = Interlace;
        Check(MFSetAttributeGUID(type, ref major, ref video), "major");
        Check(MFSetAttributeGUID(type, ref subKey, ref codec), "subtype");
        Check(MFSetAttributeSize(type, ref size, width, height), "size");
        Check(MFSetAttributeRatio(type, ref rate, fps, 1), "rate");
        Check(MFSetAttributeRatio(type, ref aspect, 1, 1), "aspect");
        Check(MFSetAttributeUINT32(type, ref lace, 2), "interlace");
        if (compressed) {
            Guid bit = AvgBitrate;
            Check(MFSetAttributeUINT32(type, ref bit, bitrate), "bitrate");
        } else {
            Guid stride = DefaultStride;
            Check(MFSetAttributeUINT32(type, ref stride, width * 4), "stride");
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
}
