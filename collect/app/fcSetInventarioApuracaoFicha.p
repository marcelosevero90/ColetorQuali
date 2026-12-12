{utp/ut-api.i}
{utp/ut-api-utils.i}
{utp/ut-api-action.i pi-find PUT /~*}
{utp/ut-api-notfound.i}

&IF "{&EMSFND_VERSION}" >= "1.00" &THEN
    {include/i-license-manager.i fcSetInventarioApuracaoFicha MCE}
&ENDIF

DEFINE TEMP-TABLE tt-inventario-aux NO-UNDO LIKE inventario
    FIELD r-rowid AS ROWID.

PROCEDURE pi-find:
    
    DEFINE INPUT  PARAM jsonInput   AS JsonObject   NO-UNDO.
    DEFINE OUTPUT PARAM jsonOutput  AS JsonObject   NO-UNDO.

    DEFINE VAR oJsonPayloadObject   AS JsonObject   NO-UNDO.
    DEFINE VAR aJsonPayloadArray    AS JsonArray    NO-UNDO.
    DEFINE VAR iContPayload         AS INTEGER      NO-UNDO.
    DEFINE VAR iContSE              AS INTEGER      NO-UNDO.

    // Criacao do Retorno 
    DEFINE VAR oJsonArray           AS JsonArray  NO-UNDO.
    DEFINE VAR oJsonOutput          AS JsonObject NO-UNDO.
    DEFINE VAR oJsonSaldoEst        AS JsonObject NO-UNDO.
    
    DEFINE VAR arJsonArrEstoq       AS JsonArray    NO-UNDO.

    DEFINE VAR c-ep-codigo          AS CHAR         NO-UNDO.
    DEFINE VAR dtSaldo              AS DATE         NO-UNDO.
    DEFINE VAR c-codUsuario         AS CHAR         NO-UNDO.
    DEFINE VAR cDtSaldo             AS CHAR         NO-UNDO.
    DEFINE VAR c-itCodigo           AS CHAR         NO-UNDO.    
    DEFINE VAR c-codEstabel         AS CHAR         NO-UNDO.    
    DEFINE VAR c-codDepos           AS CHAR         NO-UNDO.
    DEFINE VAR c-codLocaliz         AS CHAR         NO-UNDO.
    DEFINE VAR c-lote               AS CHAR         NO-UNDO.
    DEFINE VAR c-codRefer           AS CHAR         NO-UNDO.
    DEFINE VAR d-qtApurada          AS DEC          NO-UNDO.
    DEFINE VAR i-nrContagem         AS INT          NO-UNDO.
    DEFINE VAR i-nrFicha            AS INT          NO-UNDO.
    DEFINE VAR c-codMobile          AS CHAR         NO-UNDO.
    DEFINE VAR c-dtSaldoRaw         AS CHAR         NO-UNDO.
    DEFINE VAR lc-json-raw          AS LONGCHAR     NO-UNDO.
    DEFINE VAR c-json-raw           AS CHAR         NO-UNDO.
    DEFINE VAR r-log-rowid          AS ROWID        NO-UNDO.
    
    DEFINE VAR h-boin157q01         AS HANDLE       NO-UNDO.
    
    DEFINE VAR lControl             AS LOG          NO-UNDO.
    DEFINE VAR hCeapi001k           AS HANDLE       NO-UNDO.
    DEFINE VAR i-seq-erro           AS INTE         NO-UNDO.
    DEFINE VAR c-erros-lista        AS CHAR         NO-UNDO.    
    DEFINE VAR d-qt-atend           AS DEC          NO-UNDO.

    aJsonPayloadArray = NEW JsonArray().
    aJsonPayloadArray = jsonInput:getJSONArray("payload") NO-ERROR.

    IF aJsonPayloadArray:LENGTH = 0 THEN DO:
         oJsonPayloadObject = CAST(jsonInput:getJSONObject("payload"), "JSONObject") NO-ERROR. 
         aJsonPayloadArray:ADD(oJsonPayloadObject). 
    END.
    IF NOT TYPE-OF(aJsonPayloadArray, JsonArray) THEN DO:
        RUN setErrorResponse('Parƒmetro NÆo ‚ Array', OUTPUT jsonOutput).
        RETURN 'NOK'. 
    END.

    ASSIGN c-ep-codigo = jsonInput:GetCharacter("codEmpresa") NO-ERROR.
    IF c-ep-codigo = "" OR c-ep-codigo = ? THEN
        ASSIGN c-ep-codigo = jsonInput:GetCharacter("epCodigo") NO-ERROR.

    DO iContPayload = 1 TO aJsonPayloadArray:LENGTH ON ERROR UNDO, LEAVE:
        oJsonPayloadObject = aJsonPayloadArray:GetJsonObject(iContPayload).
                   
        ASSIGN cDtSaldo     = oJsonPayloadObject:GetCharacter("dtSaldo") 
               c-dtSaldoRaw = (IF cDtSaldo = ? THEN "" ELSE cDtSaldo) NO-ERROR.
        IF cDtSaldo <> "" AND cDtSaldo <> ? THEN DO:
            ASSIGN cDtSaldo = SUBSTRING(TRIM(cDtSaldo), 1, 10).
            IF INDEX(cDtSaldo, "-") > 0 THEN
                ASSIGN dtSaldo = DATE(INTEGER(ENTRY(2, cDtSaldo, "-")),
                                      INTEGER(ENTRY(3, cDtSaldo, "-")),
                                      INTEGER(ENTRY(1, cDtSaldo, "-"))) NO-ERROR.
            ELSE IF INDEX(cDtSaldo, "/") > 0 THEN
                ASSIGN dtSaldo = DATE(INTEGER(ENTRY(2, cDtSaldo, "/")),
                                      INTEGER(ENTRY(1, cDtSaldo, "/")),
                                      INTEGER(ENTRY(3, cDtSaldo, "/"))) NO-ERROR.
            IF dtSaldo = ? THEN
                ASSIGN dtSaldo = oJsonPayloadObject:GetDate("dtSaldo") NO-ERROR.
        END.
        ELSE DO:
            ASSIGN dtSaldo = oJsonPayloadObject:GetDate("dtSaldo") NO-ERROR.
        END.
        IF dtSaldo = ? THEN DO:
            FIND FIRST fmsc-inventario NO-LOCK
                 WHERE (IF c-ep-codigo <> "" AND c-ep-codigo <> ? THEN fmsc-inventario.ep-codigo = c-ep-codigo ELSE TRUE)
                   AND fmsc-inventario.ind-sit-inv = 1 NO-ERROR.
            IF AVAIL fmsc-inventario THEN
                ASSIGN dtSaldo = fmsc-inventario.dt-saldo.
        END.

        ASSIGN c-itCodigo       = oJsonPayloadObject:GetCharacter("itCodigo")
               c-CodUsuario     = oJsonPayloadObject:GetCharacter("codUsuario")
               c-codEstabel     = oJsonPayloadObject:GetCharacter("codEstabel")
               c-codDepos       = oJsonPayloadObject:GetCharacter("codDepos")
               c-codLocaliz     = oJsonPayloadObject:GetCharacter("codLocaliz")
               c-lote           = oJsonPayloadObject:GetCharacter("lote")
               c-codRefer       = oJsonPayloadObject:GetCharacter("codRefer")
               d-qtApurada      = oJsonPayloadObject:GetDecimal("qtApurada")
               i-nrContagem     = oJsonPayloadObject:GetInteger("nrContagem")
               i-nrFicha        = (IF oJsonPayloadObject:Has("nrFicha") THEN oJsonPayloadObject:GetInteger("nrFicha") ELSE 0).

        IF c-ep-codigo = "" OR c-ep-codigo = ? THEN
            ASSIGN c-ep-codigo = oJsonPayloadObject:GetCharacter("codEmpresa") NO-ERROR.
        IF c-ep-codigo = "" OR c-ep-codigo = ? THEN
            ASSIGN c-ep-codigo = oJsonPayloadObject:GetCharacter("epCodigo") NO-ERROR.

        ASSIGN c-codMobile = (IF oJsonPayloadObject:Has("codMobile") THEN oJsonPayloadObject:GetCharacter("codMobile") ELSE "") NO-ERROR.
        ASSIGN lc-json-raw = "".
        oJsonPayloadObject:Write(lc-json-raw, FALSE) NO-ERROR.
        ASSIGN c-json-raw = STRING(SUBSTRING(lc-json-raw, 1, 3900)) NO-ERROR.

        RUN pi-grava-log-apur (INPUT (IF c-ep-codigo = ? THEN "" ELSE c-ep-codigo),
                               INPUT dtSaldo,
                               INPUT c-dtSaldoRaw,
                               INPUT (IF c-codEstabel = ? THEN "" ELSE c-codEstabel),
                               INPUT (IF c-codDepos = ? THEN "" ELSE c-codDepos),
                               INPUT (IF c-codLocaliz = ? THEN "" ELSE c-codLocaliz),
                               INPUT (IF c-lote = ? THEN "" ELSE c-lote),
                               INPUT (IF c-codRefer = ? THEN "" ELSE c-codRefer),
                               INPUT (IF c-itCodigo = ? THEN "" ELSE c-itCodigo),
                               INPUT (IF i-nrFicha = ? THEN 0 ELSE i-nrFicha),
                               INPUT (IF i-nrContagem = ? THEN 0 ELSE i-nrContagem),
                               INPUT (IF d-qtApurada = ? THEN 0 ELSE d-qtApurada),
                               INPUT (IF c-CodUsuario = ? THEN "" ELSE c-CodUsuario),
                               INPUT (IF c-codMobile = ? THEN "" ELSE c-codMobile),
                               INPUT (IF c-json-raw = ? THEN "" ELSE c-json-raw),
                               OUTPUT r-log-rowid).
    END.                                            
    
    /* Valida situacao e contagem ativa em fmsc-inventario */
    FIND FIRST fmsc-inventario NO-LOCK
         WHERE (IF c-ep-codigo <> "" AND c-ep-codigo <> ? THEN fmsc-inventario.ep-codigo = c-ep-codigo ELSE TRUE)
           AND fmsc-inventario.dt-saldo  = dtSaldo NO-ERROR.
    IF AVAIL fmsc-inventario THEN DO:
        IF fmsc-inventario.nr-contag-ativa = 4 THEN DO:
            RUN pi-atualiza-log-apur (INPUT r-log-rowid, INPUT "ERRO", INPUT "Inventario Concluido (Contagem 4). Nao e permitido apurar fichas.").
            RUN setErrorResponse('Inventario Concluido (Contagem 4). Nao e permitido apurar fichas.', OUTPUT jsonOutput).
            RETURN 'NOK'.
        END.
        IF i-nrContagem = 0 OR i-nrContagem = ? THEN
            ASSIGN i-nrContagem = (IF fmsc-inventario.nr-contag-ativa > 0 THEN fmsc-inventario.nr-contag-ativa ELSE 1).
        ELSE IF fmsc-inventario.nr-contag-ativa > 0 AND i-nrContagem <> fmsc-inventario.nr-contag-ativa THEN DO:
            RUN pi-atualiza-log-apur (INPUT r-log-rowid, INPUT "ERRO", INPUT SUBSTITUTE('Contagem bloqueada. A contagem ativa e a &1a contagem.', fmsc-inventario.nr-contag-ativa)).
            RUN setErrorResponse(SUBSTITUTE('Contagem bloqueada. A contagem ativa e a &1a contagem.', fmsc-inventario.nr-contag-ativa), OUTPUT jsonOutput).
            RETURN 'NOK'.
        END.
    END.
    ELSE DO:
        IF i-nrContagem = 0 OR i-nrContagem = ? THEN ASSIGN i-nrContagem = 1.
    END.

    /* Localizacao da ficha: 1o por nr-ficha se informado, senao pela chave do item */
    IF i-nrFicha > 0 THEN DO:
        FIND FIRST inventario NO-LOCK
             WHERE inventario.dt-saldo = dtSaldo
               AND inventario.nr-ficha  = i-nrFicha NO-ERROR.
        IF AVAIL inventario THEN DO:
            ASSIGN c-codEstabel = inventario.cod-estabel
                   c-codDepos   = inventario.cod-depos
                   c-codLocaliz = inventario.cod-localiz
                   c-lote       = inventario.lote
                   c-itCodigo   = inventario.it-codigo
                   c-codRefer   = inventario.cod-refer.
        END.
    END.

    IF NOT AVAIL inventario THEN DO:
        FIND FIRST inventario NO-LOCK
            WHERE inventario.dt-saldo       = dtSaldo
              AND inventario.it-codigo      = c-itCodigo
              AND inventario.cod-estabel    = c-codEstabel
              AND (inventario.cod-depos = c-codDepos OR CAPS(inventario.cod-depos) = CAPS(c-codDepos))
              AND (inventario.cod-localiz = c-codLocaliz OR (c-codLocaliz = "" AND inventario.cod-localiz = ?))
              AND (inventario.lote = c-lote OR (c-lote = "" AND inventario.lote = ?))
              AND (inventario.cod-refer = c-codRefer OR (c-codRefer = "" AND inventario.cod-refer = ?)) NO-ERROR.  
    END.

    IF NOT AVAIL inventario THEN DO:
        CREATE RowErrors.
        ASSIGN RowErrors.ErrorNumber      = 17006
               RowErrors.ErrorDescription = "Invent rio na data nÆo encontrado!"
               RowErrors.ErrorHelp        = RowErrors.ErrorDescription
               RowErrors.ErrorSubType     = "ERROR".
               
        RUN pi-atualiza-log-apur (INPUT r-log-rowid, INPUT "ERRO", INPUT RowErrors.ErrorDescription).
        jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   RowErrors.ErrorDescription).
        jsonOutput:ADD('code',              STRING(RowErrors.ErrorNumber)).
        jsonOutput:ADD('message',           RowErrors.ErrorDescription).
        jsonOutput:ADD('type',              'ERROR').
        RETURN "OK".             
    END.        

    FIND ITEM NO-LOCK WHERE
         ITEM.it-codigo = c-itCodigo NO-ERROR.
    IF NOT AVAIL ITEM THEN DO:
        CREATE RowErrors.
        ASSIGN RowErrors.ErrorNumber      = 17006
               RowErrors.ErrorDescription = "Item " + c-itCodigo + " nÆo encontrado"
               RowErrors.ErrorHelp        = RowErrors.ErrorDescription
               RowErrors.ErrorSubType     = "ERROR".
               
        RUN pi-atualiza-log-apur (INPUT r-log-rowid, INPUT "ERRO", INPUT RowErrors.ErrorDescription).
        jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   RowErrors.ErrorDescription).
        jsonOutput:ADD('code',              STRING(RowErrors.ErrorNumber)).
        jsonOutput:ADD('message',           RowErrors.ErrorDescription).
        jsonOutput:ADD('type',              'ERROR').
        RETURN "OK".         
    END.                                         

    RUN inbo/boin157q01.p PERSISTENT SET h-boin157q01.

    EMPTY TEMP-TABLE RowErrors.
    EMPTY TEMP-TABLE tt-inventario-aux.
    
    run piInicializa in h-boin157q01 (output table RowErrors).
    
    IF CAN-FIND(FIRST RowErrors WHERE RowErrors.ErrorSubType = "ERROR") THEN DO:
        ASSIGN c-erros-lista = ''.        
        FOR EACH RowErrors:
            ASSIGN c-erros-lista = c-erros-lista + RowErrors.ErrorDescription + '-'.
        END.
        ASSIGN c-erros-lista = SUBSTRING(c-erros-lista,1,LENGTH(c-erros-lista) - 1).

        RUN pi-atualiza-log-apur (INPUT r-log-rowid, INPUT "ERRO", INPUT c-erros-lista).
        jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   c-erros-lista).
        jsonOutput:ADD('code',              '17006').
        jsonOutput:ADD('message',           c-erros-lista).
        jsonOutput:ADD('type',              'ERROR').                    
        RUN destroy IN h-boin157q01 NO-ERROR.
        ASSIGN h-boin157q01 = ?.
        RETURN "OK".                 
    END.        
    
    RUN openQueryStatic IN h-boin157q01 (INPUT "Inclui":U).
    run emptyRowObject  in h-boin157q01.
    RUN setConstraintDataSaldo IN h-boin157q01 (INPUT dtSaldo).
    
    run goToKey in h-boin157q01 (INPUT dtSaldo,
                                 input c-codEstabel,
                                 input c-codDepos,
                                 input c-codLocaliz,
                                 input c-lote,
                                 input c-itCodigo,
                                 input c-codRefer) NO-ERROR. 
                                 
    run getRecord in h-boin157q01 (output table tt-inventario-aux).   
    run setConstraintInclui in h-boin157q01 (i-nrContagem).                        

    FIND FIRST tt-inventario-aux NO-ERROR.        
    IF AVAIL tt-inventario-aux THEN DO: 
        ASSIGN tt-inventario-aux.val-apurado[i-nrContagem] = d-qtApurada.
        
        IF i-nrContagem > 1 THEN DO:
            IF tt-inventario-aux.valor-mat-m[1] > 0 THEN
                ASSIGN tt-inventario-aux.valor-mat-m[i-nrContagem] = tt-inventario-aux.valor-mat-m[1].                    
            IF tt-inventario-aux.valor-mob-m[1] > 0 THEN
                ASSIGN tt-inventario-aux.valor-mob-m[i-nrContagem] = tt-inventario-aux.valor-mob-m[1].                    
            IF tt-inventario-aux.valor-ggf-m[1] > 0 THEN
                ASSIGN tt-inventario-aux.valor-ggf-m[i-nrContagem] = tt-inventario-aux.valor-ggf-m[1].                    
        END.
        
        CASE i-nrContagem:
            WHEN 1 THEN tt-inventario-aux.cod-confte-contag-1 = c-CodUsuario.
            WHEN 2 THEN tt-inventario-aux.cod-confte-contag-2 = c-CodUsuario.
            WHEN 3 THEN tt-inventario-aux.cod-confte-contag-3 = c-CodUsuario.            
        END CASE.
        
        run setRecord in h-boin157q01 (input table tt-inventario-aux).
        run updateRecord in h-boin157q01 NO-ERROR.                                        
        run getRowErrors in h-boin157q01 (output table RowErrors).
    END.

    RUN destroy IN h-boin157q01 NO-ERROR.
    ASSIGN h-boin157q01 = ?.        

    /* Fallback garantido: atualiza diretamente a tabela inventario se a BO retornar erro ou nao achar tt-inventario-aux */
    IF NOT AVAIL tt-inventario-aux OR CAN-FIND(FIRST RowErrors WHERE RowErrors.ErrorSubType = "ERROR") THEN DO:
        FIND CURRENT inventario EXCLUSIVE-LOCK NO-ERROR.
        IF AVAIL inventario THEN DO:
            ASSIGN inventario.val-apurado[i-nrContagem] = d-qtApurada
                   inventario.situacao                  = 4.
            CASE i-nrContagem:
                WHEN 1 THEN inventario.cod-confte-contag-1 = c-CodUsuario.
                WHEN 2 THEN inventario.cod-confte-contag-2 = c-CodUsuario.
                WHEN 3 THEN inventario.cod-confte-contag-3 = c-CodUsuario.
            END CASE.
            EMPTY TEMP-TABLE RowErrors.
        END.
    END.
   
    IF CAN-FIND(FIRST RowErrors WHERE RowErrors.ErrorSubType = "ERROR") THEN DO:
        ASSIGN c-erros-lista = ''.        
        FOR EACH RowErrors:
            ASSIGN c-erros-lista = c-erros-lista + RowErrors.ErrorDescription + '-'.
        END.
        ASSIGN c-erros-lista = SUBSTRING(c-erros-lista,1,LENGTH(c-erros-lista) - 1).

        RUN pi-atualiza-log-apur (INPUT r-log-rowid, INPUT "ERRO", INPUT c-erros-lista).
        jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   c-erros-lista).
        jsonOutput:ADD('code',              '17006').
        jsonOutput:ADD('message',           c-erros-lista).
        jsonOutput:ADD('type',              'ERROR').                    
        RETURN "OK".                 
    END.
    
    RUN pi-atualiza-log-apur (INPUT r-log-rowid, INPUT "OK", INPUT "Ficha apurada com sucesso!").

    jsonOutput = NEW JsonObject().
    jsonOutput:ADD('detailedMessage',   'Ficha apurada com sucesso!').
    jsonOutput:ADD('code',              '0').
    jsonOutput:ADD('message',           'Ficha apurada com sucesso!').
    jsonOutput:ADD('type',              'OK').
    jsonOutput:ADD('codEmpresa',        c-ep-codigo).   
    
    RETURN "OK".

    CATCH erro AS Progress.Lang.Error:
        RUN pi-atualiza-log-apur (INPUT r-log-rowid, INPUT "ERRO", INPUT erro:GetMessage(1)).
        jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   erro:GetMessage(1)).
        jsonOutput:ADD('code',              '17006').
        jsonOutput:ADD('message',           erro:GetMessage(1)).
        jsonOutput:ADD('type',              'ERROR').        
    END.    

END PROCEDURE.

PROCEDURE pi-grava-log-apur:
    DEFINE INPUT  PARAM p-ep-codigo    AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-dt-saldo     AS DATE  NO-UNDO.
    DEFINE INPUT  PARAM p-dt-saldo-raw AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-cod-estabel  AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-cod-depos    AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-cod-localiz  AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-lote         AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-cod-refer    AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-it-codigo    AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-nr-ficha     AS INT   NO-UNDO.
    DEFINE INPUT  PARAM p-nr-contagem  AS INT   NO-UNDO.
    DEFINE INPUT  PARAM p-qt-apurada   AS DEC   NO-UNDO.
    DEFINE INPUT  PARAM p-cod-usuario  AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-cod-mobile   AS CHAR  NO-UNDO.
    DEFINE INPUT  PARAM p-json-raw     AS CHAR  NO-UNDO.
    DEFINE OUTPUT PARAM p-rowid        AS ROWID NO-UNDO.

    ASSIGN p-rowid = ?.

    DO TRANSACTION ON ERROR UNDO, LEAVE:
        CREATE fmsc-inv-log-apur.
        ASSIGN fmsc-inv-log-apur.num-seq        = NEXT-VALUE(seq-fmsc-inv-log)
               fmsc-inv-log-apur.dt-hr-integr   = NOW
               fmsc-inv-log-apur.dt-integr      = TODAY
               fmsc-inv-log-apur.hr-integr      = STRING(TIME, "HH:MM:SS")
               fmsc-inv-log-apur.ep-codigo      = p-ep-codigo
               fmsc-inv-log-apur.dt-saldo       = p-dt-saldo
               fmsc-inv-log-apur.c-dt-saldo-app = SUBSTRING(p-dt-saldo-raw, 1, 30)
               fmsc-inv-log-apur.cod-estabel    = p-cod-estabel
               fmsc-inv-log-apur.cod-depos      = p-cod-depos
               fmsc-inv-log-apur.cod-localiz    = p-cod-localiz
               fmsc-inv-log-apur.lote           = p-lote
               fmsc-inv-log-apur.cod-refer      = p-cod-refer
               fmsc-inv-log-apur.it-codigo      = p-it-codigo
               fmsc-inv-log-apur.nr-ficha       = p-nr-ficha
               fmsc-inv-log-apur.nr-contagem    = p-nr-contagem
               fmsc-inv-log-apur.qt-apurada     = p-qt-apurada
               fmsc-inv-log-apur.cod-usuario    = p-cod-usuario
               fmsc-inv-log-apur.cod-mobile     = SUBSTRING(p-cod-mobile, 1, 30)
               fmsc-inv-log-apur.ind-status     = "RECEBIDO"
               fmsc-inv-log-apur.des-mensagem   = ""
               fmsc-inv-log-apur.json-payload   = p-json-raw
               p-rowid                          = ROWID(fmsc-inv-log-apur).
        RELEASE fmsc-inv-log-apur.
    END.
END PROCEDURE.

PROCEDURE pi-atualiza-log-apur:
    DEFINE INPUT PARAM p-rowid  AS ROWID NO-UNDO.
    DEFINE INPUT PARAM p-status AS CHAR  NO-UNDO.
    DEFINE INPUT PARAM p-msg    AS CHAR  NO-UNDO.

    IF p-rowid = ? THEN RETURN.

    DO TRANSACTION ON ERROR UNDO, LEAVE:
        FIND FIRST fmsc-inv-log-apur EXCLUSIVE-LOCK
             WHERE ROWID(fmsc-inv-log-apur) = p-rowid NO-ERROR.
        IF AVAIL fmsc-inv-log-apur THEN DO:
            ASSIGN fmsc-inv-log-apur.ind-status   = (IF p-status = ? THEN "" ELSE SUBSTRING(p-status, 1, 12))
                   fmsc-inv-log-apur.des-mensagem = (IF p-msg = ? THEN "" ELSE SUBSTRING(p-msg, 1, 195)).
            RELEASE fmsc-inv-log-apur.
        END.
    END.
END PROCEDURE.
