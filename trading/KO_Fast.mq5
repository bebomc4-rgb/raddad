//+------------------------------------------------------------------+
//| KO_Fast — تسكير سريع من لوحة K FAST (عالسيرفر)                    |
//| بيقرا Common\Files\ko_cmd.txt كل 20ms: "id|do|bot|ticket"          |
//| وبيبعت كل أوامر التسكير سوا (OrderSendAsync) بلا ما يستنى الرد،    |
//| وبيكتب ko_res.txt: "id|sent|fail|lastRetcode|us". نبض كل ثانية بـ ko_hb.txt |
//+------------------------------------------------------------------+
#property copyright "KO SPORT"
#property version   "1.20"
#include <Trade\Trade.mqh>

input int TimerMs = 20;
// 🔒 قفل الربح بالدولار للكسر أ وب (نفس أرقام strategies_bot.py): وصل الربح lock_from ← ما بيرجع تحت (الأعلى − min(give_max, 30%))
input double A_LockFrom = 12.0;
input double A_GiveMax = 8.0;
input double B_LockFrom = 25.0;
input double B_GiveMax = 15.0;
input double GivePct = 0.3;

ulong pkT[];
double pkV[];
ulong doneT[];
// قياس حقيقي: من لحظة البعت لحد ما الوسيط يأكّد آخر تسكير (OnTradeTransaction)
ulong waitT[];
string waitId = "";
ulong waitT0 = 0;
int waitGot = 0;

CTrade trade;
const string CMD = "ko_cmd.txt", RES = "ko_res.txt", HB = "ko_hb.txt";
long lastHb = 0;

bool IsKO(long m)
  {
   if(m >= 1000000 && m < 2000000)
      m -= 1000000;
   return (m >= 76000 && m <= 77299) || (m >= 78000 && m <= 89999);
  }

string BotOf(long m)
  {
   if(m >= 1000000 && m < 2000000)
      return "B";
   if(m >= 76000 && m <= 77299)
      return "hunter";
   if(m >= 78000 && m <= 89999)
      return "A";
   return "";
  }

void WriteFile(string name, string text)
  {
   int h = FileOpen(name, FILE_WRITE | FILE_TXT | FILE_COMMON | FILE_ANSI);
   if(h == INVALID_HANDLE)
      return;
   FileWriteString(h, text);
   FileClose(h);
  }

int OnInit()
  {
   trade.SetAsyncMode(true);
   trade.SetDeviationInPoints(50);
   EventSetMillisecondTimer(TimerMs);
   Print("KO_Fast ready");
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason) { EventKillTimer(); }

int PkIdx(ulong tk)
  {
   for(int i = 0; i < ArraySize(pkT); i++)
      if(pkT[i] == tk)
         return i;
   int n = ArraySize(pkT);
   ArrayResize(pkT, n + 1);
   ArrayResize(pkV, n + 1);
   pkT[n] = tk;
   pkV[n] = -1e9;
   return n;
  }

bool Done(ulong tk)
  {
   for(int i = 0; i < ArraySize(doneT); i++)
      if(doneT[i] == tk)
         return true;
   return false;
  }

// كل 20ms: أعلى ربح لكل صفقة كسر، وإذا رجع للحد ← تسكير فوري (ما منستنى البوت)
void Guard()
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong tk = PositionGetTicket(i);
      if(tk == 0 || !PositionSelectByTicket(tk))
         continue;
      long mg = PositionGetInteger(POSITION_MAGIC);
      bool isB = (mg >= 1088400 && mg <= 1088799), isA = (mg >= 88400 && mg <= 88799);   // magic الكسر (straddle)
      if(!isA && !isB)
         continue;
      double pl = PositionGetDouble(POSITION_PROFIT);
      int k = PkIdx(tk);
      if(pl > pkV[k])
         pkV[k] = pl;
      double lf = isB ? B_LockFrom : A_LockFrom, give = isB ? B_GiveMax : A_GiveMax;
      if(pkV[k] < lf || Done(tk))
         continue;
      double lim = pkV[k] - MathMin(give, GivePct * pkV[k]);
      if(pl <= lim)
        {
         trade.SetTypeFillingBySymbol(PositionGetString(POSITION_SYMBOL));
         if(trade.PositionClose(tk))
           {
            int n = ArraySize(doneT);
            ArrayResize(doneT, n + 1);
            doneT[n] = tk;
            PrintFormat("KO_Fast lock: #%I64u peak %.2f now %.2f floor %.2f -> close", tk, pkV[k], pl, lim);
           }
        }
     }
   if(ArraySize(pkT) > 200)   // تنظيف
     {
      ArrayResize(pkT, 0);
      ArrayResize(pkV, 0);
      ArrayResize(doneT, 0);
     }
  }

void OnTimer()
  {
   Guard();
   long now = (long)TimeGMT();
   if(now != lastHb)
     {
      lastHb = now;
      WriteFile(HB, IntegerToString(now) + "|1.20");
     }
   if(!FileIsExist(CMD, FILE_COMMON))
      return;
   int h = FileOpen(CMD, FILE_READ | FILE_TXT | FILE_COMMON | FILE_ANSI);
   if(h == INVALID_HANDLE)
      return;
   string line = FileReadString(h);
   FileClose(h);
   FileDelete(CMD, FILE_COMMON);
   string p[];
   if(StringSplit(line, '|', p) < 4)
      return;
   string id = p[0], what = p[1], bot = p[2];
   ulong only = (ulong)StringToInteger(p[3]);
   ulong t0 = GetMicrosecondCount();
   ArrayResize(waitT, 0);
   waitId = id;
   waitT0 = t0;
   waitGot = 0;
   int sent = 0, fail = 0;
   uint rc = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong tk = PositionGetTicket(i);
      if(tk == 0 || !PositionSelectByTicket(tk))
         continue;
      long mg = PositionGetInteger(POSITION_MAGIC);
      double pl = PositionGetDouble(POSITION_PROFIT);
      bool take = false;
      if(what == "close_ticket")
         take = (tk == only);
      else
         if(what == "close_manual")
            take = !IsKO(mg);
         else
            if(IsKO(mg) && (bot == "" || BotOf(mg) == bot))
               take = (what == "close_all") || (what == "close_win" && pl > 0) || (what == "close_lose" && pl < 0);
      if(!take)
         continue;
      trade.SetTypeFillingBySymbol(PositionGetString(POSITION_SYMBOL));
      if(trade.PositionClose(tk))
        {
         sent++;
         int n = ArraySize(waitT);
         ArrayResize(waitT, n + 1);
         waitT[n] = tk;
        }
      else
        {
         fail++;
         rc = trade.ResultRetcode();
        }
     }
   WriteFile(RES, id + "|" + IntegerToString(sent) + "|" + IntegerToString(fail) + "|" + IntegerToString(rc) + "|" + IntegerToString((long)(GetMicrosecondCount() - t0)));
  }
//+------------------------------------------------------------------+

void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
  {
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD || ArraySize(waitT) == 0)
      return;
   for(int i = 0; i < ArraySize(waitT); i++)
      if(waitT[i] == trans.position)
        {
         waitT[i] = 0;
         waitGot++;
         break;
        }
   bool all = true;
   for(int i = 0; i < ArraySize(waitT); i++)
      if(waitT[i] != 0)
        {
         all = false;
         break;
        }
   if(all)
     {
      WriteFile("ko_done.txt", waitId + "|" + IntegerToString(waitGot) + "|" + IntegerToString((long)(GetMicrosecondCount() - waitT0)));
      ArrayResize(waitT, 0);
     }
  }
//+------------------------------------------------------------------+
