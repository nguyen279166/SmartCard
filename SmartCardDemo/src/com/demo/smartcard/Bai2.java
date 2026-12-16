//package com.demo.smartcard;
//
//import javacard.framework.*;
//
//public class MyApplet extends Applet {
//
//    private static final byte[] HO_TEN = { 'N', 'g', 'u', 'y', 'e', 'n', ' ', 'V', 'a', 'n', ' ', 'A' };
//    private static final byte[] NGAY_SINH = { '0', '1', '/', '0', '1', '/', '2', '0', '0', '4' };
//    private static final byte[] DAU_CACH = { ' ', '-', ' ' };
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
//        short len = 0;
//
//        switch (ins) {
//            case (byte) 0x01: // Chức năng 1: In họ tên
//                Util.arrayCopyNonAtomic(HO_TEN, (short) 0, buf, (short) 0, (short) HO_TEN.length);
//                len = (short) HO_TEN.length;
//                break;
//
//            case (byte) 0x02: // Chức năng 2: In ngày sinh
//                Util.arrayCopyNonAtomic(NGAY_SINH, (short) 0, buf, (short) 0, (short) NGAY_SINH.length);
//                len = (short) NGAY_SINH.length;
//                break;
//
//            case (byte) 0x03: // Chức năng 3: In cả họ tên và ngày sinh
//                Util.arrayCopyNonAtomic(HO_TEN, (short) 0, buf, (short) 0, (short) HO_TEN.length);
//                len = (short) HO_TEN.length;
//                Util.arrayCopyNonAtomic(DAU_CACH, (short) 0, buf, len, (short) DAU_CACH.length);
//                len += (short) DAU_CACH.length;
//                Util.arrayCopyNonAtomic(NGAY_SINH, (short) 0, buf, len, (short) NGAY_SINH.length);
//                len += (short) NGAY_SINH.length;
//                break;
//
//            default:
//                ISOException.throwIt(ISO7816.SW_INS_NOT_SUPPORTED);
//        }
//
//        apdu.setOutgoingAndSend((short) 0, len);
//    }
//}