{utp/ut-api.i}
{utp/ut-api-utils.i}
{utp/ut-api-action.i pi-find PUT /~*}
{utp/ut-api-notfound.i}

&IF "{&EMSFND_VERSION}" >= "1.00" &THEN
    {include/i-license-manager.i fcSetItemDocFisicoQtdConferida MCE}
&ENDIF

{include/i-freeac.i}

PROCEDURE pi-find:
    
    DEFINE INPUT  PARAM jsonInput   AS JsonObject   NO-UNDO.
    DEFINE OUTPUT PARAM jsonOutput  AS JsonObject   NO-UNDO.

    DEFINE VAR oJsonPayloadObject   AS JsonObject   NO-UNDO.
    DEFINE VAR aJsonPayloadArray    AS JsonArray    NO-UNDO.
    DEFINE VAR iContPayload         AS INTEGER      NO-UNDO.

    define var c-nro-docto          AS CHAR         NO-UNDO.
    define var c-serie-docto        AS CHAR         NO-UNDO.
    define var i-cod-emit           AS INT          NO-UNDO.
    define var i-tp-nota            AS INT          NO-UNDO.
    define var i-sequencia          AS INT          NO-UNDO.
    define var i-cont-rat-lote      AS INT          NO-UNDO.
    define var d-qt-conf            AS DEC          NO-UNDO.
    define var de-qtd-rat-lote      AS DEC          NO-UNDO.
    define var de-qtd-rat-ordem     AS DEC          NO-UNDO.
    define var de-qtd-aux           AS DEC          NO-UNDO.     

    // Criacao do Retorno 
    DEFINE VAR oJsonArray   AS JsonArray  NO-UNDO.
    DEFINE VAR oJsonOutput  AS JsonObject NO-UNDO.
    DEFINE VAR l-erro-tx    AS LOGICAL    NO-UNDO.
    DEFINE VAR c-erro-tx    AS CHARACTER  NO-UNDO.

    DEFINE BUFFER bf-it-chk FOR it-doc-fisico.
                                    
    
    /*bloco:
    DO ON ERROR UNDO, RETURN 'NOK'
       ON STOP  UNDO, RETURN 'NOK'.*/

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
        DO iContPayload = 1 TO aJsonPayloadArray:LENGTH ON ERROR UNDO, LEAVE:
            //-- Cabecalho
            oJsonPayloadObject = aJsonPayloadArray:GetJsonObject(iContPayload).
            
            ASSIGN c-nro-docto         = oJsonPayloadObject:GetCharacter("nroDocto")
                   c-serie-docto       = oJsonPayloadObject:GetCharacter("serieDocto") 
                   i-cod-emit          = oJsonPayloadObject:GetInteger("codEmitente") 
                   i-tp-nota           = oJsonPayloadObject:GetInteger("tipoNota") 
                   i-sequencia         = oJsonPayloadObject:GetInteger("sequencia") 
                   d-qt-conf           = oJsonPayloadObject:GetDecimal("quantConf") 
                   .                                   
        END.

        ASSIGN oJsonArray  = NEW JsonArray()
               oJsonOutput = NEW JsonObject().

        FIND FIRST it-doc-fisico NO-LOCK
            WHERE it-doc-fisico.serie-docto    = c-serie-docto
              AND it-doc-fisico.nro-docto      = c-nro-docto
              AND it-doc-fisico.cod-emitente   = i-cod-emit
              AND it-doc-fisico.tipo-nota      = i-tp-nota 
              AND it-doc-fisico.sequencia      = i-sequencia               
              NO-ERROR.
        IF NOT AVAIL it-doc-fisico THEN DO:
        
            CREATE RowErrors.
            ASSIGN RowErrors.ErrorNumber      = 15921
                   RowErrors.ErrorDescription = "Item Doc Fisico " + STRING(c-nro-docto) 
                                              + ' - ' + c-serie-docto + ' - ' + STRING(i-cod-emit) + ' nÆo encontrado!'                 
                   RowErrors.ErrorHelp        = RowErrors.ErrorDescription
                   RowErrors.ErrorSubType     = "ERROR".
                   
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   RowErrors.ErrorDescription).
            jsonOutput:ADD('code',              STRING(RowErrors.ErrorNumber)).
            jsonOutput:ADD('message',           RowErrors.ErrorDescription).
            jsonOutput:ADD('type',              'ERROR').
                   
            RETURN "OK".  
        END.
        
        ASSIGN de-qtd-rat-lote = 0
               i-cont-rat-lote = 0.  
        FOR EACH rat-lote NO-LOCK
            WHERE rat-lote.nro-docto    = it-doc-fisico.nro-docto
              AND rat-lote.serie-docto  = it-doc-fisico.serie-docto
              AND rat-lote.cod-emitente = it-doc-fisico.cod-emitente
              AND rat-lote.nat-operacao = ""
              AND rat-lote.sequencia    = it-doc-fisico.sequencia
              AND rat-lote.tipo-nota    = it-doc-fisico.tipo-nota
              AND rat-lote.int-2        <> 3:
        
            ASSIGN de-qtd-rat-lote = de-qtd-rat-lote + rat-lote.quantidade
                   i-cont-rat-lote = i-cont-rat-lote + 1.                    
        END.
        
        assign de-qtd-rat-ordem = 0.
        for each rat-ordem where
            rat-ordem.cod-emitente = it-doc-fisico.cod-emitente    and
            rat-ordem.serie-docto  = it-doc-fisico.serie-docto     and
            rat-ordem.nro-docto    = it-doc-fisico.nro-docto       and
            rat-ordem.nat-operacao = ""                            and
            rat-ordem.tipo-nota    = it-doc-fisico.tipo-nota and
            rat-ordem.sequencia    = it-doc-fisico.sequencia no-lock:

            assign de-qtd-rat-ordem = de-qtd-rat-ordem + rat-ordem.quantidade.
        end. 
        
        //se for somente um dep¢sito, atualiza automaticamente a quantidade
        IF i-cont-rat-lote = 1 THEN DO:            
            ASSIGN de-qtd-rat-lote = d-qt-conf.
        END.

        if  d-qt-conf <> de-qtd-rat-lote then do:
        
            CREATE RowErrors.
            ASSIGN RowErrors.ErrorNumber      = 17341
                   RowErrors.ErrorDescription = "Quantidade estoque " + STRING(de-qtd-rat-lote) + " diferente da quantidade contada " + STRING(d-qt-conf)
                   RowErrors.ErrorSubType     = "ERROR".
                   
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   RowErrors.ErrorDescription).
            jsonOutput:ADD('code',              STRING(RowErrors.ErrorNumber)).
            jsonOutput:ADD('message',           RowErrors.ErrorDescription).
            jsonOutput:ADD('type',              'ERROR').
                   
            RETURN "OK".                        
        END.        
        if  d-qt-conf < de-qtd-rat-ordem then do:
        
            CREATE RowErrors.
            ASSIGN RowErrors.ErrorNumber      = 17342
                   RowErrors.ErrorDescription = "Quantidade das ordens de compra maior que quantidade contada!"
                   RowErrors.ErrorSubType     = "ERROR".
                   
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   RowErrors.ErrorDescription).
            jsonOutput:ADD('code',              STRING(RowErrors.ErrorNumber)).
            jsonOutput:ADD('message',           RowErrors.ErrorDescription).
            jsonOutput:ADD('type',              'ERROR').
                   
            RETURN "OK".                        
        END. 
        if  it-doc-fisico.tipo-nota = 7             /* Fat Consig */
        or  it-doc-fisico.tipo-nota = 8 then do:    /* Dev Consig */

            for first saldo-terc fields (quantidade)
                where saldo-terc.cod-emitente = it-doc-fisico.cod-emitente 
                and   saldo-terc.serie-docto  = it-doc-fisico.serie-comp 
                and   saldo-terc.nro-docto    = it-doc-fisico.nro-comp
                and   saldo-terc.nat-operacao = it-doc-fisico.nat-comp 
                and   saldo-terc.it-codigo    = it-doc-fisico.it-codigo
                and   saldo-terc.cod-refer    = it-doc-fisico.cod-refer 
                and   saldo-terc.sequencia    = it-doc-fisico.seq-comp no-lock: end.
            if  avail saldo-terc 
            and d-qt-conf > saldo-terc.quantidade then do:
            
                CREATE RowErrors.
                ASSIGN RowErrors.ErrorNumber      = 29838
                       RowErrors.ErrorDescription = "Quantidade contada maior que quantidade em poder de terceiros!"
                       RowErrors.ErrorSubType     = "ERROR".
                       
                jsonOutput = NEW JsonObject().
                jsonOutput:ADD('detailedMessage',   RowErrors.ErrorDescription).
                jsonOutput:ADD('code',              STRING(RowErrors.ErrorNumber)).
                jsonOutput:ADD('message',           RowErrors.ErrorDescription).
                jsonOutput:ADD('type',              'ERROR').
                       
                RETURN "OK". 
            end.
        end.
        
        ASSIGN l-erro-tx = NO
               c-erro-tx = "".

        tx-bloco:
        DO TRANSACTION ON ERROR UNDO, LEAVE:
            FIND CURRENT it-doc-fisico EXCLUSIVE-LOCK NO-WAIT NO-ERROR.
            IF LOCKED it-doc-fisico THEN DO:
                ASSIGN l-erro-tx = YES
                       c-erro-tx = "Item da NF esta bloqueado por outro usuario (ex.: aberto no RE2001). Libere o registro e tente novamente!".
                UNDO, LEAVE.
            END.
            IF NOT AVAIL it-doc-fisico THEN DO:
                ASSIGN l-erro-tx = YES
                       c-erro-tx = "Item Doc Fisico nao disponivel para atualizacao!".
                UNDO, LEAVE.
            END.

            ASSIGN de-qtd-aux = if it-doc-fisico.quant-conf <> 0 then
                                    it-doc-fisico.quant-conf
                                else
                                    it-doc-fisico.quantidade.

            ASSIGN it-doc-fisico.quant-conf = d-qt-conf.

            //se for somente um deposito, atualiza automaticamente a quantidade
            IF i-cont-rat-lote = 1 THEN DO:
                FIND FIRST rat-lote
                    WHERE rat-lote.nro-docto    = it-doc-fisico.nro-docto
                      AND rat-lote.serie-docto  = it-doc-fisico.serie-docto
                      AND rat-lote.cod-emitente = it-doc-fisico.cod-emitente
                      AND rat-lote.nat-operacao = ""
                      AND rat-lote.sequencia    = it-doc-fisico.sequencia
                      AND rat-lote.tipo-nota    = it-doc-fisico.tipo-nota
                      AND rat-lote.int-2        <> 3
                    EXCLUSIVE-LOCK NO-WAIT NO-ERROR.
                IF LOCKED rat-lote THEN DO:
                    ASSIGN l-erro-tx = YES
                           c-erro-tx = "Rateio de lote/deposito bloqueado por outro usuario!".
                    UNDO, LEAVE.
                END.
                IF AVAIL rat-lote THEN
                    ASSIGN rat-lote.quantidade = d-qt-conf.
                RELEASE rat-lote NO-ERROR.
            END.

            IF it-doc-fisico.numero-ordem <> 0 THEN DO:
                FIND prazo-compra
                    WHERE prazo-compra.numero-ordem = it-doc-fisico.numero-ordem
                      AND prazo-compra.parcela      = it-doc-fisico.parcela
                    NO-LOCK NO-ERROR.
                IF AVAIL prazo-compra THEN DO:
                    RUN pi-aloca-ordem-cc ( NO, de-qtd-aux, ROWID(prazo-compra) ).
                    RUN pi-aloca-ordem-cc ( YES, it-doc-fisico.quant-conf, ROWID(prazo-compra) ).
                END.
            END.

            /* Alocacao do Saldo em Poder de Terceiros */
            IF  it-doc-fisico.tipo-nota = 7             /* Fat Consig */
            OR  it-doc-fisico.tipo-nota = 8 THEN DO:    /* Dev Consig */
                FIND saldo-terc
                    WHERE saldo-terc.cod-emitente = it-doc-fisico.cod-emitente
                      AND saldo-terc.serie-docto  = it-doc-fisico.serie-comp
                      AND saldo-terc.nro-docto    = it-doc-fisico.nro-comp
                      AND saldo-terc.nat-operacao = it-doc-fisico.nat-comp
                      AND saldo-terc.it-codigo    = it-doc-fisico.it-codigo
                      AND saldo-terc.cod-refer    = it-doc-fisico.cod-refer
                      AND saldo-terc.sequencia    = it-doc-fisico.seq-comp
                    EXCLUSIVE-LOCK NO-WAIT NO-ERROR.
                IF LOCKED saldo-terc THEN DO:
                    ASSIGN l-erro-tx = YES
                           c-erro-tx = "Saldo em poder de terceiros bloqueado por outro usuario!".
                    UNDO, LEAVE.
                END.
                IF AVAIL saldo-terc THEN
                    ASSIGN saldo-terc.dec-1 = saldo-terc.dec-1 - de-qtd-aux + it-doc-fisico.quant-conf
                           saldo-terc.dec-1 = IF saldo-terc.dec-1 < 0 THEN 0
                                              ELSE saldo-terc.dec-1.
                RELEASE saldo-terc NO-ERROR.
            END.

            RELEASE it-doc-fisico NO-ERROR.
        END.

        IF l-erro-tx THEN DO:
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   c-erro-tx).
            jsonOutput:ADD('code',              '17006').
            jsonOutput:ADD('message',           c-erro-tx).
            jsonOutput:ADD('type',              'ERROR').
            RETURN "OK".
        END.

        FIND FIRST bf-it-chk NO-LOCK
            WHERE bf-it-chk.serie-docto  = c-serie-docto
              AND bf-it-chk.nro-docto    = c-nro-docto
              AND bf-it-chk.cod-emitente = i-cod-emit
              AND bf-it-chk.tipo-nota    = i-tp-nota
              AND bf-it-chk.sequencia    = i-sequencia
              NO-ERROR.
        IF NOT AVAIL bf-it-chk OR bf-it-chk.quant-conf <> d-qt-conf THEN DO:
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   'Falha ao confirmar gravacao da quantidade conferida no banco de dados!').
            jsonOutput:ADD('code',              '17006').
            jsonOutput:ADD('message',           'Falha ao confirmar gravacao da quantidade conferida no banco de dados!').
            jsonOutput:ADD('type',              'ERROR').
            RETURN "OK".
        END.

        jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   'Processo realizado com sucesso!').
        jsonOutput:ADD('code',              '0').
        jsonOutput:ADD('message',           'Quantidade atualizada com sucesso no Datasul!').
        jsonOutput:ADD('quantConf',         bf-it-chk.quant-conf).
        jsonOutput:ADD('type',              'OK').   
        
        RETURN "OK".        
        
    //END.
    
    //RETURN "OK".

    CATCH erro AS Progress.Lang.Error:
        //RUN setErrorResponse(erro:GetMessage(1), OUTPUT jsonOutput).
        jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   erro:GetMessage(1)).
        jsonOutput:ADD('code',              '17006').
        jsonOutput:ADD('message',           erro:GetMessage(1)).
        jsonOutput:ADD('type',              'ERROR').        
    END. 

END PROCEDURE.


procedure pi-aloca-ordem-cc:
    /**************************************************************
    **      Aloca / Desaloca Ordens de Compra
    **      Parametros.: 1 - Aloca / Desaloca
    **                   2 - Quantidade
    **                   3 - Rowid Prazo-Compra
    ***************************************************************/
    def input param l-aloca         as logical  no-undo.
    def input param de-quant-cc     as decimal  no-undo.
    def input param rw-prazo        as rowid    no-undo.
    
    def buffer pi-prazo-compra      for prazo-compra.    

    find pi-prazo-compra 
        where rowid(pi-prazo-compra) = rw-prazo exclusive-lock no-error.
        
    if  avail pi-prazo-compra then do:
        if  l-aloca then 
            assign pi-prazo-compra.dec-1 = pi-prazo-compra.dec-1 + de-quant-cc.
        else 
            assign pi-prazo-compra.dec-1 = pi-prazo-compra.dec-1 - de-quant-cc.
            
        if  pi-prazo-compra.dec-1 < 0 then 
            assign pi-prazo-compra.dec-1 = 0.        
    end.
    RELEASE PI-PRAZO-COMPRA NO-ERROR.        
end.

