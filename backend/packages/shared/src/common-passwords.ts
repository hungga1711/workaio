/**
 * The passwords people pick most often that still pass the rule (8+ characters, letters and digits): the offline half
 * of the breached-password check (password-policy.ts), always on, no network. 4000 entries, lower case, taken in order
 * of frequency from Mark Burnett’s "10 million passwords" list (public domain) as distributed by SecLists (MIT), plus
 * a few local ones. Compared without case and without trailing punctuation.
 */
// prettier-ignore
const LIST =
  "!qaz2wsx !qazxsw2 %e2%82%ac 0000000000d 0000000000o 000777fffa 007james 01081988m 013cpfza 01telemike01 033028pw 063dyjuy 0773417k 085tzzqi 090808qwe " +
  "0987654321a 0987654321q 0cdh0v99ue 0o9i8u7y 0o9i8u7y6t 0okm9ijn 0p9o8i7u 0raziel0 0sister0 100years 101054yy 1029384756q 10293847qp 10inches " +
  "1111111111a 1111111111zz 11111111a 1111111a 1111111q 111111aa 11111aaaaa 1111aaaa 1111qqqq 111222333a 111luzer 11223344q 112233aa 118a105b 11c645df " +
  "11qq22ww 1211123a 123123123a 123123123q 123123asd 123123qq 123123qwe 123123qweqwe 1232323q 123321az 123321qaz 123321qq 123321qw 123321qwe 123321qweewq " +
  "12341234q 12344321a 12344321q 1234512i 1234554321q 1234567890a 1234567890m 1234567890o 1234567890p 1234567890q 1234567890qaz 1234567890qw " +
  "1234567890qwe 1234567890qwerty 1234567890s 1234567890w 1234567890z 1234567890zzz 123456789a 123456789aa 123456789aaa 123456789abc 123456789as " +
  "123456789asd 123456789b 123456789c 123456789d 123456789e 123456789f 123456789g 123456789i 123456789j 123456789k 123456789l 123456789m 123456789n " +
  "123456789o 123456789p 123456789q 123456789qaz 123456789qq 123456789qqq 123456789qw 123456789qwe 123456789qwer 123456789qwerty 123456789r 123456789s " +
  "123456789t 123456789v 123456789w 123456789x 123456789y 123456789z 123456789zx 123456789zxc 12345678a 12345678c 12345678d 12345678i 12345678m 12345678q " +
  "12345678qwe 12345678s 12345678w 12345678z 1234567a 1234567aa 1234567b 1234567d 1234567f 1234567k 1234567l 1234567m 1234567q 1234567qw 1234567qwertyu " +
  "1234567r 1234567s 1234567t 1234567u 1234567v 1234567w 1234567z 123456aa 123456aaa 123456ab 123456abc 123456as 123456asd 123456qaz 123456qq 123456qqq " +
  "123456qw 123456qwe 123456qwer 123456qwert 123456qwerty 123456rrr 123456ru 123456ss 123456zx 123456zxc 123456zz 123456zzz 12345abc 12345abcd 12345abcde " +
  "12345asd 12345asdfg 12345qaz 12345qqq 12345qwe 12345qwer 12345qwert 12345qwerty 12345rewq 12345tgb 12345trewq 12345zxc 12345zxcvb 1234abcd 1234asdf " +
  "1234kekc 1234qw1234qw 1234qwer 1234qwerasdf 1234qwerasdfzxcv 1234qwert 1234qwerty 1234rewq 1234rmvb 1234zxcv 1236987z 123a123a 123abc123 123as123 " +
  "123asd123 123boots1 123ewqasdcxz 123hfjdk147 123lol123 123masha 123mudar 123q123q 123qaz123 123qazwsx 123qq123 123qw123 123qwe12 123qwe123 " +
  "123qwe123qwe 123qwe321 123qwe456 123qwe456rty 123qweas 123qweasd 123qweasdzx 123qweasdzxc 123qweqwe 123qwert 123qwerty 123zxc123 12e3e456 12inches " +
  "12locked 12monkey 12monkeys 12qw12qw 12qw34er 12qw34er56ty 12qwaszx 12qwerty 12s3t4p55 132forever 133andre 134kzbip 135135ab 1357911q 141312190296q " +
  "147258369a 14vbqk9p 151nxjmt 154ugeiu 158uefas 15s9pu03 17071994a 17171717aa 17711771s 192837465q 19371ayj 1958proman 1972chev 19851985p 1986irachka " +
  "19952009sa 19mtpgam19 1a1a1a1a 1a2a3a4a 1a2a3a4a5a 1a2b3c4d 1a2b3c4d5e 1a2s3d4f 1a2s3d4f5g 1a2s3d4f5g6h 1aaaaaaa 1abcdefg 1andonly 1arsenal 1asshole " +
  "1assword 1basebal 1bbbbbbb 1bigdick 1bulldog 1butthea 1carolin 1ccccccc 1charlie 1chelsea 1chicken 1compute 1corvett 1cowboys 1creativ 1diamond " +
  "1eeeeeee 1escobar2 1ferrari 1flowers 1footbal 1freedom 1fuckyou 1gandalf 1gateway 1grizzly 1heather 1herbier 1hxboqg2 1hxboqg2s 1iiiiiii 1j9e7f6f " +
  "1jackson 1jennife 1jessica 1jjjjjjj 1ladybug 1letmein 1matthew 1melissa 1michael 1michell 1million 1monster 1mustang 1newlife 1packers 1panther " +
  "1panties 1pass1page 1passwor 1password 1patrick 1phoenix 1porsche 1q1q1q1q 1q2q3q4q 1q2q3q4q5q 1q2w3e4r 1q2w3e4r5 1q2w3e4r5t 1q2w3e4r5t6y 1q3e5t7u " +
  "1q3e5t7u9o 1qa2ws3e 1qa2ws3ed 1qa2ws3ed4rf 1qa2ws3ed4rf5tg 1qasw23ed 1qay2wsx 1qayxsw2 1qaz!qaz 1qaz1qaz 1qaz2wsx 1qaz2wsx3edc 1qaz2wsx3edc4rfv " +
  "1qaz3edc 1qaz@wsx 1qazxcvb 1qazxdr5 1qazxsw2 1qazxsw23edc 1qazxsw23edcvfr4 1qazzaq1 1qw23er4 1qwerty1 1qwertyu 1qwertyuiop 1rangers 1richard 1rosebud " +
  "1s1h1e1f1 1samanth 1scooter 1sexyred 1starwar 1steeler 1sunshin 1superma 1thunder 1tiffany 1w2q1w2q 1w2q3r4e 1w2w3w4w 1wildcat 1william 1x2zkg8w " +
  "1xrg4kcq 1xxxxxxx 1z2x3c4v 1z2x3c4v5b 1zxcvbnm 1zzzzzzz 200190ru 20091989q 201jedlz 20spanks 2112rush 212121qaz 213qwe879 221195ws 2278124q 22q04w90e " +
  "2305822q 23176djivanfros 23jordan 23skidoo 23wesdxc 23wkoa0fp78dk 2401pedro 245lufpq 248ujnfk 24pnz6kc 2502557i 254xtpss 2606642yra 260zntpc " +
  "26429vadim 267ksyjf 287hf71h 28infern 2b4dnvsx 2b8riedt 2bigtits 2bornot2 2bornot2b 2dumb2live 2hot4you 2i5fdruv 2kash6zq 2sexy2ho 2w3e4r5t 2wj2k9oj " +
  "2wsx1qaz 2wsx3edc 2wsxcde3 2wsxzaq1 2ykn5ccf 305pwzlr 311music 321ret32 32615948worms 335533aa 33rjhjds 343104ky 3611jcmg 368ejhih 380zliki 383pdjvl " +
  "38gjgeuftd 3edc4rfv 3edcvfr4 3f3fpht7op 3rjs1la7qe 3stooges 3syqo15hil 3techsrl 3xbobobo 4077mash 413276191q 41d8cd98f00b 420smoke 427cobra 42qwerty42 " +
  "4311111q 4321rewq 44e3ebda 44magnum 4506802a 454dfmcq 45m2do5bs 474jdvff 478jfszk 4809594q 4815162342a 4815162342lf 4815162342lost 48n25rcc " +
  "4904s677075 495rus19 4cranker 4ebouux8 4fa82hyx 4freedom 4g3izhox 4gxrzemq 4me2know 4r3e2w1q 4rfv3edc 4rfv5tgb 4rzp8ab7 4seasons 4z34l0ts 4z3al0ts " +
  "50spanks 51094didi 531879fiz 5411pimo 545ettvy 551scasi 554uzpad 55bgates 565hlgqo 567rntvm 59382113kevinp 5c92v5h6 5element 5gtgiaxm 5hsu75kpot " +
  "5t4r3e2w1q 5t6y7u8i 5tgb6yhn 5tgbnhy6 5unshine 5w76rnqp 5wr2i7h8 6215mila6215 625vrobg 6339cndh 640xwfkv 6458zn7a 65mustan 666satan 669e53e1 " +
  "671fsa75yt 67camaro 682regkh 6846kg3r 686xqxfg 68camaro 69camaro 6gcf636i 6jhwmqku 6xe8j2z4 6yhn7ujm 705499fh 741852kk 754740g0 7653ajl1 7654321q " +
  "766rglqy 770129ji 7777755102q 7777777a 7777777s 7777777z 777angel 789456123a 78n3s5af 7elephants 7ertu3ds 7f4df451 7gorwell 7hrdnw23 7imjfstw " +
  "7jokx7b9du 7ovtgimc 7u8i9o0p 7ugd5hip2j 80070633pc 808state 8096468644q 8218yxfz 8363eddy 863abgsg 86chevyx 87654321q 878kckxy 87e5nclizry " +
  "89231243658s 8928190a 89876065093rax 8j4ye3uz 8letters 8phrowz622 8phrowz624 8xuuobe4 911turbo 917190qq 9293709b13 9379992a 9379992q 944turbo " +
  "987654321a 987654321g 987654321q 987654321z 989244342a 999111999q 99ranger 9hmlpyjd 9kyq6fge 9z5ve9rrcz a1234567 a12345678 a123456789 a1234567890 " +
  "a123456a a123456b a123456z a19l1980 a1a1a1a1 a1a2a3a4 a1a2a3a4a5 a1b2c3d4 a1b2c3d4e5 a1l2e3x4 a1s2d3f4 a1s2d3f4g5 a1s2d3f4g5h6 a32tv8ls a3eilm2s2y " +
  "a7777777 a7nz8546 a8kd47v5 a9387670a a987654321 aa1111aa aa123321 aa123456 aaa12345 aaa123456 aaa123aaa aaaa1111 aaaaaaa1 aaron123 ab123456 ab12cd34 " +
  "abc12345 abc123456 abc123456789 abc123abc abcabc55 abcd1234 abcd12345 abcde123 abcde12345 abcdef12 abcdef123 abcdefg1 abigail1 ac2zxdty access12 " +
  "access123 access14 access16 access20 access22 access88 access99 account1 acmilan1 acun3t1x adam1234 adidas11 adidas12 adidas69 admin123 admin1234 " +
  "admin12345 admin18533362 admiral1 adriana1 adrianna1 adv12775 adxel187 aezakmi1 afrika2002 agapov58 agent007 airforce1 ajcuivd289 ak470000 al123456 " +
  "alabama1 alabama123 albert12 alberto1 alena2010 alex1234 alex12345 alex1959 alex1971 alex1973 alex1975 alex1981 alex1982 alex1987 alex1990 alex1995 " +
  "alex1996 alex1998 alex2000 alex2010 alex2112 alexander1 alexandra1 alexis01 alfredo1 alice123 alina123 alina1995 alina2006 alino4ka allan123 allen123 " +
  "allison1 allstar1 almaz666 alpha123 am4h39d8nh amadeus1 amanda01 amanda10 amanda11 amanda12 amanda18 amanda69 amber123 america1 america2 amsterdam1 " +
  "an83546921an13 ancella2 andre123 andrea11 andreas1 andrei123 andrew01 andrew10 andrew11 andrew12 andrew123 andrew13 andrew22 andrew88 andrew99 " +
  "andrey123 andyod22 anfield1 angel123 angel666 angel777 angela12 angelo4ek anhyeuem1 anhyeuem123 animal2000 animals1 anime123 anna1982 anna1984 " +
  "anna1985 anna1986 anna1987 anna1988 anna1989 anna1990 anna1997 anna2000 anna2010 anna2614 annette1 annie123 another1 anthony0 anthony1 anthony2 " +
  "anthony3 anthony4 anthony5 anthony7 anthony8 anton123 antonio1 antonio2 antonio3 apache64 apollo11 apollo13 apple123 apples12 apples123 aq1sw2de3 " +
  "aragorn1 arianna1 arizona1 arnster55 arsenal0 arsenal1 arsenal14 arsenal2 art131313 artcast2 artem123 artem1992 artem1995 artem2010 artem777 artemis1 " +
  "arwpls4u as123456 asd12345 asd123456 asd123asd asd123qwe asdasd12 asdasd123 asdasd22 asdf1234 asdf12345 asdf4321 asdf67nm asdfasdf1 asdfg123 " +
  "asdfg12345 asdfgh01 asdfgh12 asdfgh123 asdfghjkl1 asdfghjkl123 asdfjkl1 asdqwe123 asdzxc123 asfnhg66 ashley01 ashley11 ashley12 ashley19 ashley24 " +
  "ashley69 assa1234 asshole1 asshole123 asshole2 asshole3 assword1 asterix1 astra123 at4gftlw athlon64 atlanta1 auckland2010 august11 august12 august15 " +
  "august16 august22 august25 august29 august31 austin01 austin11 austin12 austin123 austin31 austin316 australia1 avalon11 avenger1 awesome1 awo8rx3wa8t " +
  "az123456 azerty12 azerty123 azfpc310 b0ll0cks b1234567 b929ezzh baby1234 baby2000 babyboy1 babygirl1 babylon5 bacardi1 backd00r bad11bad badboy69 " +
  "badiman28200 baggins1 bailey10 bailey11 bailey12 balla007 baller23 balls123 banaan123 banana12 bandit01 bandit12 bangkok1 banshee1 barbara1 barkley1 " +
  "barney01 barney11 barney12 bartman1 baseba11 basebal1 baseball1 baseball11 baseball12 baseball2 baseball3 baseball7 baseball9 basketball1 bassman1 " +
  "bastard1 batman01 batman11 batman12 batman123 batman13 batman21 batman69 batman99 battery1 bb123456 bbbbbb99 bbbbbbb1 beaches1 beano002 bear2327 " +
  "bearcat1 beardog1 beast666 beatles1 beatles4 beautiful1 beaver12 beaver69 beavis69 beckham23 beckham7 beer1234 bella123 bengals1 benjamin1 bennett1 " +
  "bentley1 bergen09 bernard1 bernie51 bethany1 bettis36 betty123 bg6njokf bigblue1 bigboy11 bigboy12 bigdaddy1 bigdick1 bigdog69 bigfoot1 bigsexy1 " +
  "bigtime1 bigtits1 bill1234 billy123 bingo123 birdman1 birthday1 birthday10 birthday100 birthday133 birthday2 birthday21 birthday26 birthday27 " +
  "birthday28 birthday299 birthday3 birthday4 birthday5 birthday54 birthday6 biscuit1 bitch123 bitches1 biteme12 biteme69 black123 black666 blackie1 " +
  "blade123 blaster1 blessed1 blink182 blondie1 blood123 blood666 blowjob1 blowme69 blue1234 blue2000 bluejay1 bluesky1 blunt420 bmvm3e46gtr bmw325is " +
  "bmw330ci bmw750il bob12345 bobby123 bobcat12 boeing74 boeing77 bogdan123 boing747 bologna1 bond0007 bond9007 bondage1 bondra12 bonjour1 boobies1 " +
  "booboo11 booboo12 booboo69 boomer22 booster1 boredboi4u boris123 born2run bosco123 boscoe01 boston12 bowling1 boy4u2ownnyc br00klyn bradley1 branden1 " +
  "brandon0 brandon00 brandon1 brandon2 brandon3 brandon6 brandon8 braves10 braves95 breaker1 brendan1 brennan1 brett123 bri5kev6 brian123 brianna1 " +
  "bridget1 brillo021 britney1 brittany1 broncos1 broncos2 broncos7 brooklyn1 brother1 brother2 brownie1 browns99 bruce123 bruins77 bruno123 bryan123 " +
  "bsheep75 bubba123 bubbles1 bubbles2 buckeye1 buddy123 buffalo1 buffett1 buffy123 buffy1ma bulat1996 bulldog1 bulldog2 bulldog7 bulls123 bunny123 " +
  "burton12 buster01 buster11 buster12 buster123 buster21 buster22 buster69 buster88 buster99 butterfly1 butthea1 buttons1 c0rvette c32649135 c3por2d2 " +
  "c43dae874d c43qpul5rz c7e4f8ezqh cab4ma99 cadr14nu cahek0980 caitlin1 calvin69 camaro67 camaro69 camaroz2 camaroz28 camelot1 cameron1 cameron7 " +
  "camille1 camp0017 campus100 candy123 cantona1 cantona7 canucks1 capital1 capital5 captain1 care1839 carla123 carlos12 carlos123 carlton1 carolina1 " +
  "caroline1 carolyn1 carrera4 carter12 carter15 cartman1 casey123 casper12 casper123 casper99 cassidy1 cassie12 catfish1 caveman1 cbr600f3 cbr600f4 " +
  "cbr600rr cbr900rr cbr929rr ccccccc1 cde34rfv cecilia1 ceisi123 celeste1 celtic1888 celtic67 celtic88 celtics1 central1 cessna15 cessna17 cessna172 " +
  "cezer121 ch1tt1ck champ123 change12 changeme1 changeme123 chaos666 charger1 chargers1 charles1 charles2 charles3 charlie0 charlie1 charlie111 " +
  "charlie123 charlie2 charlie3 charlie4 charlie5 charlie6 charlie7 charlie8 charlie9 charmed1 chase123 cheese12 chelsea0 chelsea1 chelsea2 chelsea3 " +
  "chelsea4 chelsea6 chelsea7 chelsea8 cherry12 chester1 chester2 chester3 chester7 chevy350 chevy454 chevys10 chevyz71 chicago0 chicago1 chicago2 " +
  "chicago7 chicco22 chicken0 chicken1 chicken123 chicken2 chickenwing101 chico123 chinese1 chipper1 chloe123 chocolate1 chopper1 chris123 chris200 " +
  "chris999 chrissy1 christa1 christian1 christopher1 christy1 chronic1 chuck123 chuckie1 cidkid86 cisco123 ck6znp42 clapton1 classic1 claudia1 clayton1 " +
  "clemson1 clinton1 cmu9ggzh cobra123 cobra427 cocacola1 coffee12 coleman1 colin123 colleen1 college1 collins1 colole57 colt1911 combat123654 comcast1 " +
  "command1 company123 compaq12 compaq123 compute1 computer1 connect1 connor11 control1 control2 cookie12 cookie123 cookie13 cookie59 cookies1 cooking1 " +
  "cool1234 coolguy1 coolman1 cooper11 cornell1 corrado1 corvet07 corvett1 corvette1 cosmo123 cottage1 cougars1 counter1 country1 courtney1 cowboy12 " +
  "cowboy22 cowboys1 cowboys2 cptnz062 cqub6553 cracker1 craig123 crazy123 creativ1 creative1 cricket1 crimson1 cruiser1 crystal0 crystal1 crystal2 " +
  "csfbr5yy cubbies1 cubswin1 cuddles1 cupcake1 curious1 cvzefh1gkc cyclone1 cyclops1 cygnusx1 cynthia1 d1234567 d1i2m3a4 d1lakiss d78unhxq dad2ownu " +
  "daddy123 daisy123 dakota01 dakota12 dakota99 dalejr88 dallas01 dallas11 dallas12 dallas21 dallas22 damage11 damned69 dance123 daniel01 daniel11 " +
  "daniel12 daniel123 daniel21 daniela1 danielle1 danil8098 danny001 danny123 dannym88 dante123 dapzu455 dasha123 dave1234 david123 david777 daytona1 " +
  "ddddddd1 de1987ma deadman1 deadmau5 death123 death666 debbie69 deborah1 defiant1 deflep27 delta123 demo1234 demon123 demon666 denis123 denis1988 " +
  "denman85 derrick1 deskjet1 destiny1 destiny2 detroit1 devil123 devil666 devilmaycry4 devo2706 dfyjdf846 dgl70460 di7771212 diablo11 diablo66 diablo666 " +
  "diamond1 diamond2 diamond3 diamond4 diamond6 diamond7 diamond8 diana123 dickens1 diego123 digital1 dignity7 dilbert1 dima1234 dima12345 dima1985 " +
  "dima1989 dima1990 dima1992 dima1993 dima1994 dima1995 dima1996 dima1997 dima1998 dima1999 dima2000 dima2009 dima2010 dimon4ik dm6tzsgp dodgers1 " +
  "dogbert1 doggy123 dogphil3650 dolemit1 dolphin1 dolphin2 dolphin9 dolphins1 doma77ns domainlock2005 dominic1 donna123 dont4get dorothy1 douglas1 " +
  "dragon00 dragon01 dragon10 dragon11 dragon12 dragon123 dragon13 dragon18 dragon20 dragon21 dragon22 dragon23 dragon25 dragon33 dragon64 dragon66 " +
  "dragon666 dragon69 dragon76 dragon77 dragon88 dragon99 dragons1 dragoon1 dreamer1 dro8smwq drummer1 ds7zamnw ducati74 ducati99 duchess1 dude1234 " +
  "dude1998 dumbass1 duncan21 dune2000 dupont24 durango1 dustin23 dusty123 dusty197 eae21157 eagle123 eagles05 eagles12 eagles20 easy1234 eatshit1 " +
  "eclipse1 eclipse2 eclipse9 eddie123 eduardo1 edward11 edward12 eeeeeee1 efbcapa201 eight888 ekaterina20 el345612 el546218 elaine22 electra1 element1 " +
  "elena123 eleven11 elizabeth1 elliott1 elmer251 elvira26 elvis123 emerald1 emerson1 emily123 eminem12 emmitt22 empire11 emyeuanh123 england1 english1 " +
  "enron714 enter123 episode1 eric1234 eternal1 euclid90 euro2000 eus1sue1 everest1 everton1 explore1 express1 extra300 extreme1 f00tball f15eagle " +
  "f8yruxoj faith123 falcon11 falcon12 falcon16 falcon69 falcons1 fallout2 fallout3 family01 fantasy1 fantasy7 farside1 fathead1 fatima753357 fatluvr69 " +
  "favorite2 favorite3 favorite4 favorite5 favorite6 favorite7 favorite8 fbi11213 fcc5nky2 feather1 felix123 ferrari1 ferrari2 ferrari3 ferrari5 fetish01 " +
  "fetish69 fffffff1 ffvdj474 fhntv1998 fiction6 fiction7 fifa2008 fifa2010 fifa2011 fighter1 fighting54 finance1 firefly1 fireman1 firstone123 fish1234 " +
  "fishing1 fjnq8915 fk8bhydb fkbyf001 fkg7h4f3v6 fkojn6gb flash123 flipper1 florian1 florida1 florida2 flower12 flowers1 flyers88 flyers99 fm12mn12 " +
  "footbal1 football1 football12 football2 ford9402 fordf150 fordf250 fordf350 fordgt40 forest11 forest99 forever1 forever21 formula1 forrest1 fortune1 " +
  "fortune12 forward1 foxtrot1 france98 frances1 francis1 frank123 frankie1 fre_ak8yj fred1234 freddie1 freddy12 free4all freedom0 freedom1 freedom2 " +
  "freedom3 freedom4 freedom5 freedom7 freedom8 freedom9 freeman1 friday13 friends1 frogger1 frogman1 front242 fsd9shtyu fubar123 fuck1234 fucker11 " +
  "fucker69 fuckme69 fuckoff1 fuckoff2 fuckyou0 fuckyou1 fuckyou12 fuckyou123 fuckyou2 fuckyou6 fuckyou69 fuckyou7 fuckyou8 futyn007 fylhtq95 g0dz1ll4 " +
  "g1234567 gabriel1 gabriel12 gabriel2 gamer123 gandalf0 gandalf1 gandalf2 gandalf3 gangsta1 garfield1 garrett1 gateway1 gateway2 gateway3 gators96 " +
  "gb15kv99 gborv526 gbplf123 gemini11 gemini69 general1 generic1 genesis1 genesis2 geolog323 george01 george11 george12 george13 georgia1 georgia2 " +
  "germany1 gerrard8 gerrity1 gfgf1234 gfhjkm007 gfhjkm11 gfhjkm12 gfhjkm123 gfhjkm1234 gfhjkm13 gfhjkm135 gfhjkm22 gfif1991 gfxqx686 ggggggg1 ghbdtn12 " +
  "ghbdtn123 ghbdtnbr1 ghhh47hj764 ghhh47hj7649 ghjcnj123 ghjcnjnfr1 ghost123 giants56 gilbert1 gillian1 ginger11 ginger12 ginger123 gizmo123 gizmodo1 " +
  "gizmodo2 glock9mm gn56gn56 gnasher23 gobuffs2 goddess1 golf1234 golfer01 golfer11 golfer12 golfer23 golfing1 gonzo123 goober12 good12345 good123654 " +
  "good4you google12 google123 gordolee85 gordon24 gorilla1 grace123 grandma1 gre69kik green123 greenday1 gregory1 grendel1 gretzky9 griffin1 grizzly1 " +
  "groupd2013 gsgba368 gsxr1000 gsxr1100 gtogto43 guinness1 guitar12 gundam00 gunners1 gunther1 gustavo1 gy3yt2rgls gznybwf13 h200svrm h397pnvr h9iymxmc " +
  "halflife2 hallo123 hambone1 hamburg1 hammer11 hammer12 hammer22 hammer69 hammer99 hammers1 hamster1 hannah01 hannah11 hannah12 hanoi123 hansolo1 " +
  "happy100 happy123 hardcore1 harley01 harley11 harley12 harley13 harley69 harley88 harley99 harmony1 harrison1 harry123 hawaii50 hawkdog79 hawkeye1 " +
  "hd764nw5d7e1vb1 heat7777 heather1 heather2 heather6 hedj2n4q hejsan123 hello123 hello1234 hendrix1 henry123 herbert0 herbert1 hershey1 hesoyam1 " +
  "hesoyam123 hhhhhhh1 higgins1 highway1 hihje863 history1 hitman47 hkger286 hobbes12 hockey10 hockey11 hockey12 hockey14 hockey19 hockey21 hockey22 " +
  "hockey69 hockey77 hockey99 holiday1 holland1 hollister1 holly123 homer123 honda250 honda450 hondas2000 honey123 hooters1 hopeful1 hopkins1 horndog1 " +
  "horny123 hot2trot hotsex69 hotshot1 house123 houston1 hshfd4n279 hummerh2 hunt0802 hunter01 hunter11 hunter12 hunter123 hunter22 hunter69 hunter99 " +
  "hunting1 huskers1 huskies1 hustler1 hxp4life hzze929b iampurehaha2 ibill123 icam4usb icecube1 iceman69 iforgot1 igor1234 ihateyou1 iiiiiii1 ikilz083 " +
  "ikmvw103 iloveme1 iloveme2 iloveyou1 iloveyou11 iloveyou12 iloveyou123 iloveyou143 iloveyou2 ilya1234 ilya1992 imagine1 incubus1 india123 indiana1 " +
  "indians1 inferno1 ingram01 integra1 internet1 iqzzt580 ireland1 irina123 irish123 ironman1 ironman2 is3yeusc isabella1 isacs155 italian1 ivan1985 " +
  "ivan1996 ivan2010 iverson3 j0nathan j1234567 j3qq4h7h2v jabroni1 jack1234 jack5225 jackass1 jackass2 jackie69 jackoff1 jackpot3 jackson1 jackson2 " +
  "jackson5 jacob123 jake1234 jake5253 jalal123 jamaica1 james007 james123 jamesbond007 jameson1 jamie123 january1 january2 jarhead1 jasmine1 jasmine2 " +
  "jasmine3 jasmine5 jasmine9 jason123 jasper12 jaydog472 jayhawk1 jazz1234 jazzman1 jbond007 jeff1234 jeffery1 jeffrey1 jennife1 jennifer1 jenny123 " +
  "jericho1 jerry123 jesse123 jessica0 jessica1 jessica2 jessica3 jessica6 jessica7 jessica8 jesus123 jesus777 jesusis1 jg3h4hfn jhnjgtl12 jhrl0821 " +
  "jigei743ks jillian1 jimbo123 jimmy123 jjjjjjj1 jo9k2jw2 johanna1 john1234 johnny69 johnny99 johnson1 johnson2 johnson4 joker123 joker666 joker777 " +
  "jonathan1 jor23dan jordan00 jordan01 jordan11 jordan12 jordan123 jordan18 jordan20 jordan22 jordan23 jordan45 jordan99 joseph10 joseph11 joseph12 " +
  "joshua01 joshua10 joshua11 joshua12 joshua19 joxury8f jtuac3my juggalo1 julia123 julie456 jumpman23 june1503 junior01 junior12 junior123 junior13 " +
  "junior24 jupiter1 jupiter2 just4fun just4you justice1 justice2 justin01 justin10 justin11 justin12 justin123 juvis123 jzf7qf2e k1234567 k123456789 " +
  "k9dls02a k9vvos0a kamelia2011 kanmax1994 karen123 karolina1 katie123 katrina1 katya123 kayla123 kcj9wx5n kd189nlcih keith123 kekskek1 kelly001 " +
  "kelly123 kendall1 kennedy1 kenneth1 kenny123 kenshin1 kenwood1 kevin123 keywest1 kfnju842 khongbiet1 khongco123 kickass1 killer00 killer01 killer11 " +
  "killer12 killer123 killer13 killer23 killer66 killer666 killer69 killer77 killer99 kimber45 kimberly1 king1234 kingdom1 kirill123 kitty123 kki177hk " +
  "kkkkkkk1 klaudia1 klingon1 knight12 knight99 kodaira52 koetsu13 kolia123 kondom25 kordell1 kr9z40sy kristen1 kristin1 krystal1 ktnj2010 kudos4ever " +
  "kumar123 kzsfj874 l0swf9gx l58jkdjp! l8g3bkde lacrosse1 ladybug1 lainth88 lakers08 lakers12 lakers24 lakers32 lakers34 lalala123 larry123 laura123 " +
  "lebron23 left4dead left4dead2 legolas1 len2ski1 lena1982 lena2010 lena2011 leonard1 lesbian1 letmein0 letmein1 letmein123 letmein2 letmein22 letmein3 " +
  "letmein4 letmein6 letmein7 letmein9 leto2010 lewie622 lexmark1 lexus300 lg2wmgvr lhbjkjubz2957704 liberty1 liberty2 lickme69 lincoln1 lincoln7 " +
  "linda123 lindros8 lindsay1 lindsey1 lineage2 lisa1234 lithium1 liverp00l liverpool1 ljb4dt7n lllllll1 lobster1 locoman0 logan123 logging7 logitech1 " +
  "lol123123 lol12345 lol123456 lolki123 lolkin09 lollol12 lollol123 lololyo123 london11 london12 london123 london20 london22 london99 looking1 looking4 " +
  "loosee123 lopas123 lorenzo1 loser123 losfix16 lost4815162342 lotrfotr34 lotus123 louis123 love1234 love12345 love2000 love2010 love2011 love4eve " +
  "love4ever love4you love5683 loveme89 loveyou1 loveyou2 lovezp1314 lp2568cskt lsdlsd12 lsia9dnb9y lucas123 lucifer1 lucifer666 lucky123 lucky777 " +
  "lukas123 luv2epus luv2fuck lvbnhbq1 lvjdp383 lzbs2twz lzhan16889 m1234567 m1garand m6cjy69u35 m7hsqstm ma123123123 machine1 macross1 macross7 macsan26 " +
  "madala11 maddog69 madison0 madison1 madison2 madison3 madison9 madmax11 madonna1 maestro1 maggie01 maggie10 maggie11 maggie12 magic123 magical123 " +
  "magpies1 mailcreated5240 makeksa11 maks2010 maks5843 malcolm1 mallard1 mama1234 mama12345 mama1963 mama1964 mama1965 mama2010 mamma123 mammoth1 " +
  "manager1 mancity1 mandy123 mangust6403 manning1 manzey20 mapet123456 marcius2 margaret1 maria123 mariana1 marie123 marilyn1 marina123 mariner1 " +
  "marines1 marino13 mario123 marissa1 mark1234 mark3434 marlboro1 marley12 married1 martin01 martin11 martin12 martina1 martini1 maryann1 mash4077 " +
  "masha123 masha1998 mason123 massive1 master00 master01 master10 master11 master12 master123 master13 master21 master22 master23 master55 master66 " +
  "master69 master77 master99 masterb8 masters1 matchbox20 matilda1 matkhau1 matkhau123 matkhau12345 matrix01 matrix12 matrix123 matrix13 matrix69 " +
  "matrix99 matt1234 matthew0 matthew1 matthew2 matthew3 matthew6 matthew7 matthew8 matthew9 mattylad10 maureen1 maurice1 maverick1 max33484 maxim1935 " +
  "maximus1 maximus2 maxwell1 maxwell2 maynard1 mazda323 mazda626 mazdamx5 mazdarx7 mazdarx8 mccool24 mclaren1 mclarenf1 mdmaiwa3 meat1492 medical1 " +
  "megafon77 megaman1 megan123 meister1 melanie1 melanie2 melinda1 melissa1 melissa2 melissa3 melissa6 melissa7 melvin69 memphis1 mercedes1 mercury1 " +
  "mercury7 merlin01 merlin11 merlin12 merlin21 merlin69 merlin99 mermaid1 messiah1 metal123 metal666 metallica1 metro2033 mets1986 miami305 michael0 " +
  "michael1 michael12 michael2 michael3 michael4 michael5 michael6 michael7 michael8 michael9 michele1 michelle1 mick7278 mickey01 mickey11 mickey12 " +
  "mickey22 mickey69 mickey99 midnight1 mike1234 mike12345 mikey123 milkman1 miller12 miller31 millie11 million1 mimi92139 mine2306 minecraft123 miranda1 " +
  "miruvor79 misfit99 misfits1 misha1111 misha123 mission1 missy123 mistral1 misty123 mittens1 mjbnbna1 mnbvcxz1 molly123 mom4u4mm mommy123 momoney1 " +
  "monday12 money111 money123 money4me money777 monica12 monica69 monique1 monitor1 monitor2 monkey00 monkey01 monkey10 monkey11 monkey12 monkey123 " +
  "monkey13 monkey20 monkey21 monkey22 monkey23 monkey24 monkey66 monkey69 monkey77 monkey99 monkeys1 monster1 monster2 monster7 monster9 montana1 " +
  "montgom240 monty123 mookie12 moom4242 moom4261 moose123 morgan01 morgan12 mother12 mounta1n mouse123 movies23 mtwapa1a muffin11 muffin12 munson15 " +
  "murphy01 music101 music123 mustang0 mustang1 mustang2 mustang3 mustang4 mustang5 mustang6 mustang67 mustang69 mustang7 mustang8 mustang9 mustard1 " +
  "mvtnr765 mwq6qlzo mxaigtg5 my2girls my3girls mymoney1 myspace1 myspace2 mystery1 myxworld4 n7td4bjl n8skfswa nancy123 napster1 naruto010 naruto12 " +
  "naruto123 naruto99 nascar03 nascar08 nascar20 nascar24 nascar88 nascar99 nastya1995 nastya1997 nastya2010 nata1980 natalia1 natalie1 natalie2 natas666 " +
  "natasha1 natasha123 natasha2 nathan12 nathan22 natural1 naughty1 nautica1 ncc1701a ncc1701d ncc1701e ncc74656 nccpl25282 ndshnx4s necron99 nemesis1 " +
  "nemrac58 nemvxyheqdd5oqxyxyzi nepbr2009 neptune1 netware1 network1 network2 newlife1 newpass1 newpass2 newpass3 newpass6 newport1 newport2 " +
  "newproject2004 newyork1 newyork2 nhfdvfnjkju123 nicholas1 nick1234 nicolas1 nicolas2 nicole01 nicole11 nicole12 nicole123 nicole18 nicole23 nigger123 " +
  "nightmare1 nike1234 nikita123 nikita1998 nikita2000 nikita95 nikita99 nikki123 nikolay9 ninja123 nintendo1 nintendo64 nirvana1 nirvana9 nissan350z " +
  "nnnnnnn1 nohack04 nokia123 nokia2700 nokia3110 nokia3230 nokia3250 nokia3310 nokia5130 nokia5200 nokia5228 nokia5230 nokia5300 nokia5310 nokia5320 " +
  "nokia5530 nokia5610 nokia5800 nokia6120 nokia6131 nokia6230 nokia6230i nokia6233 nokia6300 nokia6303 nokia6500 nokia6630 nokia7070 nokia7610 nokia8800 " +
  "nokiae51 nokian70 nokian73 nokian82 nokian95 nolimit5 nolimit8 nolimit9 noname123 noncapa0 nonrev67 noodles1 not4u2no note1234 nothing0 nothing1 " +
  "nthvbyfnjh2 ntktdbpjh1994 nuaddn9561 number10 number20 nwo4life o1l2e3g4 o4izdmxu oakland1 obvious1 oc247ngucz oceans11 october1 october2 october3 " +
  "october6 october7 october8 odgez8j3 odt4p6sv8 ofclr278 ojp123456 oktober7 oleg1994 oleg1995 oleg1996 olemiss1 olga1976 oliver99 ololo123 omega123 " +
  "onelove1 onetwo12 onetwo34 online12 onlyone4 ooicu812 oooooo99 ooooooo1 open1234 opopop11 optimus1 oqglh565 orange10 orange11 orange12 orange22 " +
  "orange44 orange77 orange88 orange99 oranges1 orioles1 orion123 orlando1 oscar123 oskar123 othello1 ou812345 ou8124me ow8jtcs8t ownage123 ozlq6qwm " +
  "p0015123 p030710p$e4o p0o9i8u7 p0o9i8u7y6 p1234567 p1nkb178 p2ssw0rd p3nnywiz p455w0rd p4ssw0rd p4ssword p@ssw0rd p@ssword1 pa55w0rd pa55word pablo123 " +
  "pacific1 packard1 packers1 packers4 paintball1 painter1 pakistan1 palace22 paladin1 pancake1 panda123 pandora1 pandora2 pantera1 panther1 panther2 " +
  "panther5 panthers1 panties1 panties2 paradox1 paraklast1974 paris123 parker01 parker12 parol123 parol999 pasha123 pass1234 pass1821 pass1wor pass1word " +
  "passat99 passion1 passw0rd passw0rd1 passwor1 password0 password00 password01 password1 password10 password11 password12 password123 password1234 " +
  "password12345 password13 password2 password21 password22 password23 password3 password4 password5 password6 password69 password7 password8 password88 " +
  "password9 password99 patch123 patches1 patrick0 patrick1 patrick2 patrick3 patrick4 patrick7 patrick8 patrick9 patriot1 paul1234 paula123 paulina1 " +
  "paycheck1 payton34 peace123 peaches1 peaches2 peacock1 peanut11 peanut12 peanuts1 pebbles1 pedro123 peekab00 peewee51 pegasus1 penguin1 penguin6 " +
  "penguin8 penis123 penny123 pentium1 pentium2 pentium3 pentium4 pepper01 pepper11 pepper12 pepper123 pepper14 pepper76 pepsi123 perfect1 pervert1 " +
  "peter123 peugeot406 pfqwtd27121988 pgszt6md phantom1 phantom2 phantom3 phezc419hv phil1234 philips1 phillip1 phish123 phish420 phoenix1 phoenix2 " +
  "phoenix3 phoenix7 phoenix8 pi314159 piazza31 picasso1 piccolo1 pickles1 pikachu1 pilot123 pineapple1 pinky123 pioneer1 pippen33 pirates1 pistons1 " +
  "pitbull1 pizza123 plastic1 plat1num playboy1 playboy2 playboy6 player21 player69 playstation2 playstation3 plhy6hql plumber1 poiu0987 poiu1234 " +
  "pokemon00 pokemon1 pokemon12 pokemon123 pokemon2 poker123 pol123456 polaris1 police22 polina2009 polly123 polniypizdec0211 polniypizdec110211 polo1234 " +
  "polopolo09 pon32029 pontiac1 poochie1 poohbear1 pool6123 popcorn1 poppy123 porn1234 porn4life porno123 porol777 porsche1 porsche8 porsche9 porsche911 " +
  "postov10 postov1000 power123 power666 powerof3 pp00pp00 pqnr67w5 pr1ncess precious1 prelude1 premier1 preston1 primetime21 prince11 prince12 princess1 " +
  "printer1 private1 private5 privet123 process1 prodigy1 project1 promote3 ps253535 psw333333 psychnaut1 psycho78 ptfe3xxp pudding1 pufunga7782 pumpkin1 " +
  "pumpkin2 punter12 purple01 purple11 purple12 purple13 purple69 pussy101 pussy123 pussy4me pxx3eftp pyramid1 pyramid7 q1234567 q12345678 q123456789 " +
  "q1234567890 q123456q q123q123 q1q1q1q1 q1q2q3q4 q1q2q3q4q5 q1w2e3r4 q1w2e3r4t q1w2e3r4t5 q1w2e3r4t5y6 q1w2e3r4t5y6u7 q1w2e3r4t5y6u7i8 " +
  "q1w2e3r4t5y6u7i8o9p0 q2w3e4r5 q4n2jdeh q8zo8wzq qawsed123 qaz12345 qaz123456 qaz123wsx qaz12wsx qaz1wsx2 qaz26101778 qazwsx11 qazwsx12 qazwsx123 " +
  "qazwsx1234 qazwsx12345 qazwsxedc1 qazwsxedc123 qazxsw12 qazxsw123 qazxsw21 qazxswedc123 qcmfd454 qmezrxg4 qmpq39zr qpful542 qq123456 qq123456789 " +
  "qqqq1111 qqqqqqq1 quality1 quant4307 quant4307s quantum1 quattro6 queenas8151 qw123456 qw12er34 qw12qw12 qwaszx12 qwaszx123 qwe123456 qwe123asd " +
  "qwe123qwe qwe123qwe123 qwe123rty qweasd12 qweasd123 qweasdzxc1 qweasdzxc123 qweqwe12 qweqwe123 qwer1209 qwer1234 qwer12345 qwer4321 qwert123 qwert1234 " +
  "qwert12345 qwert54321 qwerty00 qwerty01 qwerty02 qwerty09 qwerty10 qwerty100 qwerty11 qwerty111 qwerty12 qwerty123 qwerty1234 qwerty12345 qwerty123456 " +
  "qwerty123456789 qwerty13 qwerty1992 qwerty2010 qwerty21 qwerty22 qwerty23 qwerty32 qwerty321 qwerty33 qwerty555 qwerty66 qwerty666 qwerty69 qwerty77 " +
  "qwerty777 qwerty78 qwerty789 qwerty88 qwerty89 qwerty99 qwerty999 qwertyu1 qwertyu123 qwertyu8 qwertyuiop1 qwertyuiop10 qwertyuiop12 qwertyuiop123 " +
  "qwertyuiop12345 qwest123 r1234567 r2d2c3p0 r2d2c3po r2d2r2d2 r3ady41t r3vi3wpass r4e3w2q1 rabbit12 rabbit66 racecar02 racecar1 rachael1 rachel69 " +
  "radar123 radical1 radio123 rahul123 raiders0 raiders1 raiders2 rainbow1 rainbow2 rainbow6 rainbow7 rainman1 rambler1 rambo123 rammstein1 random123 " +
  "ranger01 ranger02 ranger11 ranger12 ranger21 ranger69 ranger75 ranger98 ranger99 rangers1 rangers2 rangers9 raptors1 rashley198 rasta220 rattolo58 " +
  "raven123 raymond1 rb26dett rdgpl3ds ready2go reality3 rebbyt34 rebecca1 rebecca2 red12345 redbird1 redbull1 redcar27 redhat50 redhead1 redneck1 " +
  "redskin1 redskins1 redsox01 redsox04 redsox11 redsox12 redsox19 redsox20 redsox24 redsox99 redwing1 redwings1 redwood1 reggie31 retired1 retry123 " +
  "review69 revival47 rfnthbyf1988 rhind101 ricardo1 richard0 richard1 richard2 richard3 richard7 richard8 riptide1 river123 rjhjdf777 rlzwp503 robert01 " +
  "robert11 robert12 robert19 robert22 robert99 roberta1 roberto1 robin123 rock1234 rocket21 rocket69 rocket88 rockstar1 rocky123 rodman91 roger123 " +
  "rolltide1 roma1990 roma1993 roma1996 roma2010 roman123 roman222 roman777 romance1 romeo123 ronaldo1 ronaldo123 ronaldo7 ronaldo9 ronaldo99 rooney10 " +
  "rooster1 rosebud1 roxanne1 rrrrrrr1 rt6ytere rugby123 runescape1 runner12 running1 rush2112 russell1 russell2 russian7 rusty123 rvgmw2gl rz93qpmq " +
  "s1234567 s12345678 s123456789 s1s2s3s4 s456123789 s5r8ed67s s7fhs127 s9te949f saab9000 sabbath1 sabrina1 sadie123 safeu851 sahtm069 sahtm080 saigon123 " +
  "sailing1 saisg002 sally123 sam138989 samanth1 samantha1 samara63 sammy123 sampson1 samson12 samsung1 samsung123 samsung2 samuel12 samurai1 sanchez1 " +
  "sanders1 sanders2 sandi1172 sandman1 sandra11 sandy123 sanek123 sanity72 sanity729 santa234 santafe1 santana5 sarah123 sasha007 sasha111 sasha123 " +
  "sasha1234 sasha12345 sasha1988 sasha1991 sasha1992 sasha1993 sasha1994 sasha1995 sasha1996 sasha1997 sasha1998 sasha2000 sasha2010 sasha2011 sasha777 " +
  "sasha_007 sassy123 sat321321 satan666 satana666 sataniv1993 satchel1 saun24865709 sausage1 savannah1 save13tx sc0tland scanner1 scarface1 scarlet1 " +
  "schalke0 schalke04 schmidt1 school12 science1 scooby11 scooby12 scooter1 scooter2 scooter3 scooter5 scooter6 scooter7 scorpio1 scorpio2 scorpio6 " +
  "scorpio7 scott123 scottie1 scoubidou2 scoubidou6 scrappy1 scratch1 scruffy1 scuba123 sd3lpgdr sd3utre7 sdh686drth sdsadee23 seabass1 searock6 seattle1 " +
  "seattle2 sebastian1 sebora64 sebring1 secret12 secret123 secret99 section8 security1 segblue2 selfok2013 semperfi1 senha123 serega123 sergey12 " +
  "sergey123 service01 service1 service321 seven777 sevenof9 seventy7 sevilia1 sex12345 sex4free sexy1234 sh4d0w3d shadow00 shadow01 shadow10 shadow11 " +
  "shadow12 shadow1212 shadow123 shadow13 shadow14 shadow22 shadow69 shadow88 shadow99 shadows1 shampoo1 shane123 shaney14 shannon1 shannon2 shaolin1 " +
  "sharon69 shearer9 shelley1 sherman1 shirley1 shit1234 shithead1 shock123 shooter1 shopping1 shotgun1 shrike01 shygirl1 siemens1 sierra01 silence1 " +
  "silver01 silver11 silver12 silver22 silver33 silver69 silver77 silver99 simba123 simon123 simpson1 sinatra1 sintesi07 sissy123 sk84life sk8board " +
  "sk8ordie skate123 skeeter1 skinner1 skipper1 skorpion39 skyline1 skyline3 skywalk1 slacker1 slava123 slayer123 slayer66 slayer666 slayer69 slayers1 " +
  "slick123 slimed123 slipknot1 slipknot666 slot2009 smile123 smile4me smith123 smoke420 smokey01 smokey12 smokey22 smooth15 snake123 snapper1 snh4life " +
  "snickers1 sniper01 sniper12 sniper123 snoopy12 snoopy69 snowball1 snowman1 soccer01 soccer09 soccer10 soccer11 soccer12 soccer123 soccer13 soccer14 " +
  "soccer15 soccer16 soccer17 soccer18 soccer19 soccer20 soccer21 soccer22 soccer23 soccer33 soccer69 soccer77 soccer99 sochi2014 softball1 sojdlg123aljg " +
  "soldier1 soledad32 solly735 solomon1 something1 sonic123 sonic593 sony1234 sooners1 sophie01 sophie12 sophieh6 soso123aljg space199 spam967888 " +
  "spankme1 spanner1 sparky01 sparky11 sparky12 sparky69 sparky99 sparrow1 spartak1922 spartan1 spartan117 spawn666 speaker1 special1 spencer1 spencer2 " +
  "spider10 spider12 spider16 spiderman1 spiderman3 spike123 spring12 spring99 spurs123 sputnik1 sr20dett ssbt8ae2 ssptx452 sssssss1 stalker1 stalker123 " +
  "stalker2 stanley1 stanley2 star1234 star6767 start123 startrek1 starwar1 starwars1 station1 station2 stayout1 stealth1 steam181 steeler1 steelers1 " +
  "stella12 steph123 stephen1 steve121 steve123 stewart1 stickdaddy77 stinger1 stooges3 storm123 str8edge strange1 strider1 striker1 strip4me student1 " +
  "studio54 stupid12 sublime1 subzero1 success1 success2 sucker69 suckit69 suckmy1k summer00 summer01 summer02 summer03 summer04 summer05 summer06 " +
  "summer07 summer08 summer10 summer11 summer12 summer13 summer20 summer22 summer69 summer98 summer99 sunny123 sunrise1 sunsh1ne sunshine1 sunshine2 " +
  "sunshine69 super123 superma1 superman1 superman123 superman2 support1 sureno13 surfer69 surfing1 susan123 sutvsc5ysaa suzanne1 sveta123 sweet123 " +
  "sweet666 sweet987 sweetie1 sweetu70 swimmer1 swinger1 sword123 sydney12 sys64738 system12 system32 t34vfrc1991 t3fkvkmj t5r4e3w2q1 table54781 take8422 " +
  "tamwsn3sja tango123 tanya123 tarheel1 tasha123 tatiana1 taylor01 taylor11 taylor12 tdeir8b2 teacher1 teacher2 teddy123 telefon1 temp1234 tempest1 " +
  "tennis01 tennis11 tennis12 tennis22 tequila1 terrell1 terry123 test1234 testing1 testing123 testing2 teufelo7 texas123 thecure1 thegame1 theking1 " +
  "thekiwi1 thelast1 theman22 theresa1 therock1 thesims2 thomas01 thomas10 thomas11 thomas12 thomas123 thomas13 thomas19 thomas21 thomas22 thor5200 " +
  "thumper1 thunder0 thunder1 thunder2 thunder3 thunder5 thunder7 thunder9 tiburon1 tiffany1 tiffany2 tiger123 tiger200 tigers01 tigers11 tigers12 " +
  "tigger01 tigger11 tigger12 tigger13 tigger69 tigger99 timmy123 timothy1 timothy2 timoxa94 tiribon12 titanic1 tm371855 tmjxn151 toilatoi123 tomcat14 " +
  "tommy123 tornado1 toronto1 toshiba1 toyota91 tracker1 tracy123 trader12 traffic1 trailer1 transam1 trek5200 trident1 trigger1 trigger2 trim7gun " +
  "trinity1 trinity3 tristan1 triumph1 trojans1 trooper1 trooper2 trouble1 trouble2 trrim777 trucker1 trumpet1 trustn01 trustno1 tttttt99 ttttttt1 " +
  "tu190022 tuczno18 tuesday1 turbo911 turkey50 tvxtjk7r twelve12 twenty20 twisted1 tyler123 tylerca310 tyrik123 tyson123 u4slpwra uhtvkby17 uiegu451 " +
  "ukqmwhj6 ultra123 unb4g9ty unicorn1 unknown1 up9x8rww user1122 usethis1 usmc0311 usmc1775 usuckballz1 uto29321 uuuuuuu1 v123456789 vader123 valerie1 " +
  "vampire1 vanessa1 vanilla1 vaz21074 vaz21083 vaz21093 vaz21099 vbhjh123 vegas123 venom121293 venom123 ventura1 veritas1 verizon1 vermont1 vespa123 " +
  "vfif1986 vfrcbv123 vfvf2011 vfvfgfgf123 vg08k714 vicious1 victor12 victoria1 victory1 vietnam123 vika1234 vika1995 vika1996 vika1998 vika2001 vika2010 " +
  "vika2011 vikings1 vikings2 vincent1 vintage1 viper123 vitalik1 vitalik123 vkfwx046 vlad1234 vlad1994 vlad1995 vlad1996 vlad1997 vlad1998 vlad2000 " +
  "vlad7788 vladimir1 volvo240 volvo850 volvofh12 volvos40 volvos60 volvos80 volvov70 vova12345 vova1992 vova2010 voyager1 voyager2 vsjasnel12 vurdf5i2 " +
  "vw198m2n w00tw00t w1234567 w1w2w3w4 w2dlww3v5p w3e4r5t6 w74156900 w8gkz2x1 walkman555 wallace1 wallace2 walleye1 walter34 wapbbs_1 war3demo warcraft1 " +
  "warcraft3 warhammer40k warlock1 warlord1 warrior1 warrior2 wasd1234 wasdwasd1 water123 weare138 weather1 websol76 webster1 welcome0 welcome1 welcome12 " +
  "welcome123 welcome2 welcome4 welcome5 welcome7 welcome8 welkom01 wenef45313 wert1234 werty123 west1234 western1 westham1 wg8e3wjf whatever1 whiskey1 " +
  "whisper1 whitney1 wifey200 wildcat1 wildman1 william0 william1 william2 william3 william6 william7 william8 williams1 willie12 willow01 willy123 " +
  "windows1 windows2 windows9 windsor1 winner12 winner69 winnipeg261 winston1 winston2 winston6 winter00 winter01 winter11 winter12 winter98 winter99 " +
  "wizard12 wltfg4ta wnmaz7sd wolfman1 woody123 workaio1 workaio123 workspace1 workspace123 world123 wow12345 wowlook1 wp2003wp wrest666 wrestle1 " +
  "wrestling1 wrinkle1 wrinkle5 wutang36 wwr8x9pu wwwooo1234 wwwwwww1 x002tp00 x123456x x4ww5qdr x72jhhu3z xaccess2 xakep1234 xiaoyua123 xohzi3g4 " +
  "xsvnd4b2 xsw21qaz xsw23edc xsw2zaq1 xxx12345 xxxp455w0rd5 xxxxxxx1 xyh28af4 xzsawq21 yamaha12 yamahar1 yamahar6 yankee23 yankees0 yankees1 yankees2 " +
  "yankees3 yankees4 yankees7 yankees9 yanshi1982 ybrbnf_25 year2000 year2005 yellow12 yellow22 yes90125 yfcnz123 ym3cautj yourmom1 yousuck1 yqlgr667 " +
  "yr8wdxcq ytdxz2ca yuitre12 yujyd360 yvtte545 yxkck878 yy5rbfsc yyyyyyy1 yzerman1 z1234567 z123456789 z123456z z1x2c3v4 z1x2c3v4b5 z1x2c3v4b5n6 " +
  "z1x2c3v4b5n6m7 z1z2z3z4 z3cn2erv zachary1 zaphod42 zaq!2wsx zaq11qaz zaq12345 zaq123wsx zaq12qaz zaq12wsx zaq12wsxcde3 zaq1@wsx zaq1xsw2 zaq1xsw2cde3 " +
  "zaq1zaq1 zaqwsx123 zebra123 zenit2011 zidane10 ziggy123 zimmer483 zippo123 zippy123 zjses9evpa zldej102 zolushka2 zorro123 zpflhjn1 zqjphsyf6ctifgu " +
  "zse4xdr5 zsecyus56 zx123456 zx123456789 zxasqw12 zxc12345 zxc123zxc zxcasdqwe123 zxcv1234 zxcvb09876 zxcvb123 zxcvb12345 zxcvbn12 zxcvbn123 " +
  "zxcvbn123456 zxcvbn3215 zxcvbnm1 zxcvbnm12 zxcvbnm123 zxcvbnm123456789 zz123456 zz8807zpl zzzzzzz1 ";

let set: Set<string> | null = null;
export function isCommonPassword(pw: string): boolean {
  set ??= new Set(LIST.split(" ").filter(Boolean));
  const p = pw.toLowerCase();
  return set.has(p) || set.has(p.replace(/[^a-z0-9]+$/, ""));
}
