import { spawn } from "node:child_process";
import fs from "node:fs";
import { RoomError } from "../store/room-error";

/**
 * The Explorer folder window through its COM interface: the one .NET Framework wraps is the old
 * tree. The invisible topmost owner keeps it above the browser, which a background process could
 * not do otherwise. The chosen path goes to stdout in base64, since the console code page would
 * not carry every character of it.
 */
const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ConcosFolderWindow {
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid id, out IntPtr result);
        void GetParent(out IShellItem parent);
        void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }
    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileDialog {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr types);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(IShellItem item);
        void SetFolder(IShellItem item);
        void GetFolder(out IShellItem item);
        void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out IShellItem item);
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid id, out IShellItem item);

    public static string Pick(IntPtr owner, string start, string title) {
        IFileDialog dialog = (IFileDialog)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")));
        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | 0x20 | 0x40 | 0x800); // pick folders, file system only, must exist
        dialog.SetTitle(title);
        if (!String.IsNullOrEmpty(start)) {
            Guid id = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
            IShellItem folder;
            SHCreateItemFromParsingName(start, IntPtr.Zero, ref id, out folder);
            dialog.SetFolder(folder);
        }
        int result = dialog.Show(owner);
        if (result == unchecked((int)0x800704C7)) { return null; } // cancelled
        Marshal.ThrowExceptionForHR(result);
        IShellItem item;
        dialog.GetResult(out item);
        string path;
        item.GetDisplayName(0x80058000, out path);
        return path;
    }
}
'@
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; FormBorderStyle = 'None'; Opacity = 0; StartPosition = 'CenterScreen'; Size = '1,1' }
$owner.Show()
$owner.Activate()
$path = [ConcosFolderWindow]::Pick($owner.Handle, $env:CONCOS_PICK_START, $env:CONCOS_PICK_TITLE)
$owner.Close()
if ($path) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($path))) }
`;

let windowOpen = false;

function isDirectory(target: string): boolean {
    try {
        return fs.statSync(target).isDirectory();
    }
    catch {
        return false;
    }
}

/**
 * Opens the folder window of Windows on this computer and resolves to the chosen folder, or null when
 * it was closed without one. A browser cannot do this: it never tells a page the path of a folder.
 * Aborting `signal` closes the window.
 */
export async function pickFolder(startPath: string | null, signal: AbortSignal): Promise<string | null> {
    if(process.platform != "win32") {
        throw new RoomError("The folder window is only available on Windows; type the path instead.");
    }
    if(windowOpen == true) {
        throw new RoomError("A folder window is already open.");
    }
    windowOpen = true;
    try {
        return await new Promise<string | null>((resolve, reject) => {
            const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", WINDOWS_SCRIPT], {
                windowsHide: true,
                stdio: ["ignore", "pipe", "ignore"],
                signal: signal,
                env: {
                    ...process.env,
                    CONCOS_PICK_START: startPath != null && isDirectory(startPath) == true ? startPath : "",
                    CONCOS_PICK_TITLE: "concos: 문서 폴더 선택",
                },
            });
            let output = "";
            child.stdout.on("data", (chunk: Buffer) => {
                output += chunk.toString("latin1");
            });
            child.once("error", () => {
                if(signal.aborted == true) {
                    resolve(null);
                    return;
                }
                reject(new RoomError("The folder window could not be opened."));
            });
            child.once("close", (code) => {
                if(code != 0 && signal.aborted == false) {
                    reject(new RoomError("The folder window could not be opened."));
                    return;
                }
                resolve(output == "" ? null : Buffer.from(output, "base64").toString("utf8"));
            });
        });
    }
    finally {
        windowOpen = false;
    }
}
