//java
//package com.demo.smartcard;
//
//import javacard.framework.*;
//
//public class MyApplet extends Applet {
//
//    private byte[] dataStore;
//    private short dataLen;
//    private static final byte DELIMITER = (byte) ';';
//
//    private MyApplet() {
//        dataStore = new byte[128];
//        dataLen = 0;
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
//        if (ins == (byte) 0x01) { // Nhận chuỗi tổng hợp xuống thẻ
//            dataLen = apdu.setIncomingAndReceive();
//            Util.arrayCopyNonAtomic(buf, ISO7816.OFFSET_CDATA, dataStore, (short) 0, dataLen);
//            return;
//        }
//
//        if (ins == (byte) 0x02) { // Xuất từng phần hoặc cả chuỗi theo P1
//            if (p1 == (byte) 0x05) { // In cả chuỗi
//                Util.arrayCopyNonAtomic(dataStore, (short) 0, buf, (short) 0, dataLen);
//                apdu.setOutgoingAndSend((short) 0, dataLen);
//                return;
//            }
//
//            if (p1 < 1 || p1 > 4) {
//                ISOException.throwIt(ISO7816.SW_WRONG_P1P2);
//            }
//
//            short currentField = 1;
//            short startIdx = 0;
//            short endIdx = dataLen;
//
//            for (short i = 0; i < dataLen; i++) {
//                if (dataStore[i] == DELIMITER) {
//                    if (currentField == p1) {
//                        endIdx = i;
//                        break;
//                    }
//                    currentField++;
//                    if (currentField == p1) {
//                        startIdx = (short) (i + 1);
//                    }
//                }
//            }
//
//            short fieldLen = (short) (endIdx - startIdx);
//            Util.arrayCopyNonAtomic(dataStore, startIdx, buf, (short) 0, fieldLen);
//            apdu.setOutgoingAndSend((short) 0, fieldLen);
//            return;
//        }
//
//        ISOException.throwIt(ISO7816.SW_INS_NOT_SUPPORTED);
//    }
//}