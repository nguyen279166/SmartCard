//package com.demo.smartcard;
//
//import javacard.framework.*;
//
//public class MyApplet extends Applet {
//
//    private byte[] hoTen;
//    private short lenHoTen;
//    private byte[] ngaySinh;
//    private short lenNgaySinh;
//
//    private MyApplet() {
//        hoTen = new byte[64];
//        ngaySinh = new byte[16];
//        lenHoTen = 0;
//        lenNgaySinh = 0;
//    }
//
//    public static void install(byte[] bArray, short bOffset, byte bLength) {
//        new MyApplet().register(bArray, (short) (bOffset + 1), bArray[bOffset]);
//    }
//
//    public void process(APDU apdu) {
//        if (selectingApplet()) {
//            return;
//        }
//
//        byte[] buf = apdu.getBuffer();
//        byte ins = buf[ISO7816.OFFSET_INS];
//        byte p1 = buf[ISO7816.OFFSET_P1];
//
//        switch (ins) {
//            case (byte) 0x01: // Nhập họ tên từ Client
//                lenHoTen = apdu.setIncomingAndReceive();
//                Util.arrayCopyNonAtomic(buf, ISO7816.OFFSET_CDATA, hoTen, (short) 0, lenHoTen);
//                break;
//
//            case (byte) 0x02: // Nhập ngày sinh từ Client
//                lenNgaySinh = apdu.setIncomingAndReceive();
//                Util.arrayCopyNonAtomic(buf, ISO7816.OFFSET_CDATA, ngaySinh, (short) 0, lenNgaySinh);
//                break;
//
//            case (byte) 0x03: // In thông tin theo P1
//                short outLen = 0;
//                if (p1 == (byte) 0x01) { // Case 1: In họ tên
//                    Util.arrayCopyNonAtomic(hoTen, (short) 0, buf, (short) 0, lenHoTen);
//                    outLen = lenHoTen;
//                } else if (p1 == (byte) 0x02) { // Case 2: In ngày sinh
//                    Util.arrayCopyNonAtomic(ngaySinh, (short) 0, buf, (short) 0, lenNgaySinh);
//                    outLen = lenNgaySinh;
//                } else if (p1 == (byte) 0x03) { // Case 3: In cả họ tên và ngày sinh
//                    Util.arrayCopyNonAtomic(hoTen, (short) 0, buf, (short) 0, lenHoTen);
//                    outLen = lenHoTen;
//                    buf[outLen++] = (byte) ' ';
//                    buf[outLen++] = (byte) '-';
//                    buf[outLen++] = (byte) ' ';
//                    Util.arrayCopyNonAtomic(ngaySinh, (short) 0, buf, outLen, lenNgaySinh);
//                    outLen += lenNgaySinh;
//                } else {
//                    ISOException.throwIt(ISO7816.SW_WRONG_P1P2);
//                }
//                apdu.setOutgoingAndSend((short) 0, outLen);
//                break;
//
//            default:
//                ISOException.throwIt(ISO7816.SW_INS_NOT_SUPPORTED);
//        }
//    }
//}