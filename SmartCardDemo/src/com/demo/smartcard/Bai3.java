//package com.demo.smartcard;
//
//import javacard.framework.*;
//
//public class MyApplet extends Applet {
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
//        short a = (short) (buf[ISO7816.OFFSET_P1] & 0xFF);
//        short b = (short) (buf[ISO7816.OFFSET_P2] & 0xFF);
//        short ketQua = 0;
//
//        switch (ins) {
//            case (byte) 0x01: // Cộng
//                ketQua = (short) (a + b);
//                Util.setShort(buf, (short) 0, ketQua);
//                apdu.setOutgoingAndSend((short) 0, (short) 2);
//                break;
//
//            case (byte) 0x02: // Trừ
//                ketQua = (short) (a - b);
//                Util.setShort(buf, (short) 0, ketQua);
//                apdu.setOutgoingAndSend((short) 0, (short) 2);
//                break;
//
//            case (byte) 0x03: // Nhân
//                ketQua = (short) (a * b);
//                Util.setShort(buf, (short) 0, ketQua);
//                apdu.setOutgoingAndSend((short) 0, (short) 2);
//                break;
//
//            case (byte) 0x04: // Chia
//                if (b == 0) {
//                    ISOException.throwIt(ISO7816.SW_WRONG_P1P2);
//                }
//                buf[0] = (byte) (a / b);
//                buf[1] = (byte) (a % b);
//                apdu.setOutgoingAndSend((short) 0, (short) 2);
//                break;
//
//            default:
//                ISOException.throwIt(ISO7816.SW_INS_NOT_SUPPORTED);
//        }
//    }
//}