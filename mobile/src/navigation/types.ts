import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { Receipt } from '../api/upi';

export type PayParams = {
  payee?: string;
  amountPaise?: number;
  note?: string;
  source?: 'MANUAL' | 'QR';
  /** A QR with an amount: the amount can't be edited (BR §3.4). */
  fixedAmount?: boolean;
};

/** What the PIN and result screens show about the payment being authorised. */
export type PaymentContext = {
  paymentId: string;
  payeeName: string;
  payeeHandle?: string;
  amountPaise: number;
  pinExpiresAt: string | null;
  pinExpiresInSeconds?: number | null;
  fromAccountId: string;
  fromLabel: string;
  payerHandle: string | null;
  merchant: boolean;
};

export type TabParamList = {
  Home: undefined;
  PayTab: undefined;
  Requests: { tab?: 'incoming' | 'outgoing' } | undefined;
  History: undefined;
};

export type RootStackParamList = {
  Login: undefined;
  NotActivated: undefined;
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  Pay: PayParams | undefined;
  Pin: PaymentContext;
  Result: { receipt: Receipt; context: PaymentContext };
  Scan: undefined;
  MyQr: undefined;
  RequestMoney: undefined;
  SetPin: { accountId?: string } | undefined;
};

export type RootScreenProps<K extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, K>;
export type TabScreenProps<K extends keyof TabParamList> = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, K>,
  NativeStackScreenProps<RootStackParamList>
>;
